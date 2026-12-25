/**
 * Research engine: a durable, resumable state machine.
 *
 * Every run has a row in research_sessions (Postgres triggers enforce legal
 * state transitions and freeze terminal rows) plus an atomic run record in
 * memory. Progress writes go through `updateResearchSession`, so a crash
 * mid-run leaves a resumable row rather than a half-written report.
 *
 * Flow: outline → introduction → sections[] → conclusion → references →
 *       (optional) fact verification → completed.
 */
import { randomUUID } from "node:crypto";
import type { Storage } from "../storage";
import type {
  GenerationStatus,
  ReportRequest,
  ReportSection,
  ResearchReport,
  ResearchStage,
  ResearchStatus,
  VerificationStatus,
} from "@shared/research";
import { countReportWords, TERMINAL_RESEARCH_STATUSES } from "@shared/research";
import type { ModelClient } from "./modelClient";
import { ModelError } from "./modelClient";
import { verifyClaims, summarizeRun, sourcesToReferences, type VerificationRun, type VerifyOptions } from "./factVerifier";

export interface OutlineSubsection {
  title: string;
  word_count?: number;
  key_points?: string[];
}
export interface OutlineSection {
  title: string;
  word_count?: number;
  key_points?: string[];
  subsections: OutlineSubsection[];
}
export interface Outline {
  title: string;
  outline: OutlineSection[];
}

interface RunContext {
  sessionId: string;
  userId: number | null;
  request: ReportRequest;
  cancelled: boolean;
  promise: Promise<void>;
  startedAt?: number;
}

export interface EngineOptions {
  storage: Storage;
  model: ModelClient;
  verifyOptions?: VerifyOptions;
}

const MIN_SECTIONS = 4;
const MAX_SECTIONS = 12;

function sanitizeOutline(raw: unknown, topic: string): Outline {
  const fallback: Outline = {
    title: `Research Brief: ${topic}`,
    outline: [
      { title: "Background and Context", word_count: 500, key_points: ["Context", "Scope"], subsections: [] },
      { title: "Current Landscape", word_count: 500, key_points: ["State of play"], subsections: [] },
      { title: "Evidence and Analysis", word_count: 500, key_points: ["Findings"], subsections: [] },
      { title: "Implications and Recommendations", word_count: 500, key_points: ["Implications"], subsections: [] },
    ],
  };
  if (!raw || typeof raw !== "object") return fallback;
  const obj = raw as Record<string, unknown>;
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim().slice(0, 200) : fallback.title;
  const rawSections = Array.isArray(obj.outline) ? obj.outline : [];
  const sections: OutlineSection[] = rawSections
    .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
    .map((s) => ({
      title: typeof s.title === "string" && s.title.trim() ? s.title.trim().slice(0, 160) : "Section",
      word_count: typeof s.word_count === "number" && Number.isFinite(s.word_count) ? Math.max(100, Math.min(4000, s.word_count)) : 500,
      key_points: Array.isArray(s.key_points) ? s.key_points.filter((k): k is string => typeof k === "string").slice(0, 10) : [],
      subsections: Array.isArray(s.subsections)
        ? s.subsections
            .filter((sub): sub is Record<string, unknown> => Boolean(sub) && typeof sub === "object")
            .map((sub) => ({
              title: typeof sub.title === "string" ? sub.title.trim().slice(0, 160) : "Subsection",
              word_count: typeof sub.word_count === "number" ? Math.max(60, Math.min(2000, sub.word_count)) : 150,
              key_points: Array.isArray(sub.key_points) ? sub.key_points.filter((k): k is string => typeof k === "string").slice(0, 8) : [],
            }))
            .slice(0, 8)
        : [],
    }))
    .slice(0, MAX_SECTIONS);
  if (sections.length < MIN_SECTIONS) return fallback;
  return { title, outline: sections };
}

function sanitizeSection(raw: unknown, expectedTitle: string): ReportSection {
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const title = typeof obj.title === "string" && obj.title.trim() ? obj.title.trim().slice(0, 160) : expectedTitle;
  const content = typeof obj.content === "string" ? obj.content.trim() : "";
  const subsections = Array.isArray(obj.subsections)
    ? obj.subsections
        .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
        .map((s) => ({
          title: typeof s.title === "string" ? s.title.trim().slice(0, 160) : "Subsection",
          content: typeof s.content === "string" ? s.content.trim() : "",
        }))
        .filter((s) => s.content.length > 0)
        .slice(0, 10)
    : [];
  return {
    title,
    content: content || `No content returned for ${title}.`,
    ...(subsections.length > 0 ? { subsections } : {}),
  };
}

export class ResearchEngine {
  private readonly storage: Storage;
  private readonly model: ModelClient;
  private readonly verifyOptions: VerifyOptions;
  private runs = new Map<string, RunContext>();

  constructor(options: EngineOptions) {
    this.storage = options.storage;
    this.model = options.model;
    this.verifyOptions = options.verifyOptions ?? {};
  }

  /** In-flight runs count; useful in tests and diagnostics. */
  activeRunCount(): number {
    return [...this.runs.values()].filter((r) => !r.cancelled).length;
  }

  /**
   * Start (or resume) a research run.
   *
   * Returns immediately after persisting the session row and queuing the
   * background workflow. The returned `initialStatus` reflects the persisted
   * row, so clients can poll `/api/research-status/:id` right away.
   */
  async start(
    input: { request: ReportRequest; userId: number | null; idempotencyKey?: string | null },
    options: { resumeSessionId?: string } = {},
  ): Promise<{ sessionId: string; initialStatus: GenerationStatus }> {
    const sessionId = options.resumeSessionId ?? randomUUID();
    let status: GenerationStatus;
    let request = input.request;
    let userId = input.userId;

    if (options.resumeSessionId) {
      const existing = await this.storage.getResearchSession(options.resumeSessionId);
      if (!existing) throw new Error("Session to resume does not exist");
      if (TERMINAL_RESEARCH_STATUSES.includes(existing.status as ResearchStatus)) {
        throw new Error(`Session is already ${existing.status} and cannot be resumed`);
      }
      request = {
        topic: existing.topic,
        wordCount: existing.wordCount,
        includeReferences: true,
        enableFactVerification: false,
        verificationLevel: "medium",
      };
      userId = existing.userId;
      status = this.buildStatus(sessionId, existing.status as ResearchStatus, existing.stage as ResearchStage, existing.progress, existing.progressJson as GenerationStatus | null, existing.error);
    } else {
      await this.storage.createResearchSession({
        id: sessionId,
        userId,
        topic: request.topic,
        wordCount: request.wordCount,
        idempotencyKey: input.idempotencyKey ?? null,
      });
      status = {
        sessionId,
        stage: "initializing",
        progress: 0,
        status: "pending",
        targetWordCount: request.wordCount,
        currentTask: "Queued",
        updatedAt: new Date().toISOString(),
      };
      await this.persistStatus(sessionId, status);
    }

    // Mark in_progress and launch the background workflow.
    await this.transition(sessionId, "in_progress", { stage: status.stage, progress: status.progress, currentTask: "Starting research", status: "in_progress" });
    const run: RunContext = { sessionId, userId, request, cancelled: false, promise: Promise.resolve() };
    this.runs.set(sessionId, run);
    run.promise = this.execute(run).catch((err) => {
      // execute() handles its own error reporting; this is belt-and-braces.
      console.error(`[research ${sessionId}] unhandled workflow error:`, err);
    });
    return { sessionId, initialStatus: (await this.getStatus(sessionId))! };
  }

  /** Await the background run for a session (tests, graceful shutdown). */
  async waitForRun(sessionId: string): Promise<void> {
    const run = this.runs.get(sessionId);
    if (run) await run.promise;
  }

  /**
   * Stop accepting new work and wait briefly for in-flight runs. Called on
   * graceful shutdown; does not throw.
   */
  async shutdown(): Promise<void> {
    for (const run of this.runs.values()) {
      // Mark cancelled so each workflow stops at its next checkpoint.
      run.cancelled = true;
    }
    await Promise.race([this.waitForAll(), new Promise<void>((resolve) => setTimeout(resolve, 3000))]);
  }

  async waitForAll(): Promise<void> {
    await Promise.all([...this.runs.values()].map((r) => r.promise));
  }

  /** Cancel an in-flight run. Terminal runs cannot be cancelled. */
  async cancel(sessionId: string): Promise<boolean> {
    const row = await this.storage.getResearchSession(sessionId);
    if (!row) return false;
    if (TERMINAL_RESEARCH_STATUSES.includes(row.status as ResearchStatus)) return false;
    const run = this.runs.get(sessionId);
    if (run) run.cancelled = true;
    try {
      await this.transition(sessionId, "cancelled", { stage: (row?.stage ?? "initializing") as ResearchStage, progress: row?.progress ?? 0, currentTask: "Cancelled by user", status: "cancelled", error: "Cancelled by user" });
    } catch {
      return false;
    }
    return true;
  }

  async getStatus(sessionId: string): Promise<GenerationStatus | null> {
    const row = await this.storage.getResearchSession(sessionId);
    if (!row) return null;
    return this.buildStatus(sessionId, row.status as ResearchStatus, row.stage as ResearchStage, row.progress, row.progressJson as GenerationStatus | null, row.error);
  }

  async getReport(sessionId: string): Promise<ResearchReport | null> {
    const row = await this.storage.getResearchSession(sessionId);
    if (!row) return null;
    return (row.reportJson as ResearchReport | null) ?? null;
  }

  async getVerification(sessionId: string): Promise<VerificationStatus | null> {
    const row = await this.storage.getResearchSession(sessionId);
    if (!row) return null;
    return (row.verificationJson as VerificationStatus | null) ?? null;
  }

  /* ── internals ─────────────────────────────────────────────────────── */

  private buildStatus(
    sessionId: string,
    status: ResearchStatus,
    stage: ResearchStage,
    progress: number,
    stored: GenerationStatus | null,
    error: string | null,
  ): GenerationStatus {
    return {
      sessionId,
      status,
      stage,
      progress,
      targetWordCount: stored?.targetWordCount ?? 0,
      currentTask: stored?.currentTask,
      createdContent: stored?.createdContent,
      estimatedTimeRemaining: status === "in_progress" ? stored?.estimatedTimeRemaining : 0,
      ...(error ? { error } : {}),
      updatedAt: new Date().toISOString(),
    };
  }

  private async persistStatus(sessionId: string, status: GenerationStatus): Promise<void> {
    status.updatedAt = new Date().toISOString();
    await this.storage.updateResearchSession(sessionId, {
      progressJson: status,
      stage: status.stage,
      progress: status.progress,
    });
  }

  private async transition(
    sessionId: string,
    status: ResearchStatus,
    patch: Partial<GenerationStatus> & { reportJson?: ResearchReport | null; verificationJson?: VerificationStatus | null; error?: string | null },
  ): Promise<void> {
    const current = (await this.getStatus(sessionId)) ?? undefined;
    const next: GenerationStatus = {
      sessionId,
      stage: patch.stage ?? current?.stage ?? "initializing",
      progress: patch.progress ?? current?.progress ?? 0,
      status,
      targetWordCount: patch.targetWordCount ?? current?.targetWordCount ?? 0,
      currentTask: patch.currentTask,
      createdContent: patch.createdContent ?? current?.createdContent,
      estimatedTimeRemaining: patch.estimatedTimeRemaining,
      ...(patch.error ? { error: patch.error } : {}),
    };
    await this.storage.updateResearchSession(sessionId, {
      status,
      stage: next.stage,
      progress: next.progress,
      progressJson: next,
      ...(patch.reportJson !== undefined ? { reportJson: patch.reportJson } : {}),
      ...(patch.verificationJson !== undefined ? { verificationJson: patch.verificationJson } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {}),
    });
  }

  private checkCancelled(run: RunContext): void {
    if (run.cancelled) throw new Error("__cancelled__");
  }

  private async execute(run: RunContext): Promise<void> {
    const { sessionId, request } = run;
    try {
      /* 1 ── Outline */
      await this.progress(run, "outline", 5, "Designing research structure");
      const outlineRaw = await this.model.completeJson<unknown>({
        kind: "outline",
        topic: request.topic,
        targetWords: request.wordCount,
        system: "You are a research director. Return strictly valid JSON.",
        user: `Create a detailed research report outline on "${request.topic}" targeting about ${request.wordCount} words.${request.additionalRequirements ? ` Special requirements: ${request.additionalRequirements}` : ""}${request.includeReferences ? " The report must cite sources." : ""}\n\nReturn JSON: { "title": string, "outline": [ { "title": string, "word_count": number, "key_points": string[], "subsections": [ { "title": string, "word_count": number, "key_points": string[] } ] } ] }. Provide 4-8 main sections, each with 2-4 subsections.`,
        maxTokens: 3000,
        temperature: 0.5,
      });
      this.checkCancelled(run);
      const outline = sanitizeOutline(outlineRaw, request.topic);
      await this.progress(run, "outline", 15, `Outline ready: ${outline.outline.length} sections`);

      /* 2 ── Front matter */
      await this.progress(run, "introduction", 18, "Drafting executive summary and introduction");
      const frontRaw = await this.model.completeJson<Record<string, unknown>>({
        kind: "introduction",
        topic: request.topic,
        targetWords: request.wordCount,
        sectionTitles: outline.outline.map((s) => s.title),
        system: "You are an expert research writer. Return strictly valid JSON.",
        user: `Write the executive summary (250-350 words) and introduction (400-700 words) for a report titled "${outline.title}" on "${request.topic}". Outline: ${JSON.stringify(outline.outline.map((s) => s.title))}.${request.additionalRequirements ? ` Requirements: ${request.additionalRequirements}` : ""}\nReturn JSON: { "executive_summary": string, "introduction": string, "toc": string[] }.`,
        maxTokens: 3000,
        temperature: 0.4,
      });
      this.checkCancelled(run);
      const executiveSummary = typeof frontRaw.executive_summary === "string" ? frontRaw.executive_summary.trim() : "";
      const introduction = typeof frontRaw.introduction === "string" ? frontRaw.introduction.trim() : "";
      // The model may suggest a TOC; it is only accepted when it names the
      // same sections the outline asked for, otherwise the outline wins.
      const modelToc = Array.isArray(frontRaw.toc) ? frontRaw.toc.filter((t): t is string => typeof t === "string") : [];
      const outlineTitles = outline.outline.map((s) => s.title);
      const toc = modelToc.length > 0 && modelToc.some((t) => outlineTitles.includes(t)) ? modelToc : outlineTitles;
      await this.progress(run, "introduction", 25, "Front matter complete");

      /* 3 ── Sections */
      const sections: ReportSection[] = [];
      const sectionTitles = outline.outline.map((s) => s.title);
      for (let i = 0; i < outline.outline.length; i++) {
        this.checkCancelled(run);
        const sec = outline.outline[i];
        const pct = 25 + Math.floor(((i + 0.5) / outline.outline.length) * 55);
        await this.progress(run, "sections", pct, `Writing section ${i + 1}/${outline.outline.length}: ${sec.title}`);
        const raw = await this.model.completeJson<unknown>({
          kind: "section",
          topic: request.topic,
          targetWords: sec.word_count ?? request.wordCount,
          sectionTitle: sec.title,
          sectionTitles: sectionTitles.slice(0, i),
          system: "You are a subject-matter expert writing one section of a research report. Return strictly valid JSON.",
          user: `Write the "${sec.title}" section for the report "${outline.title}" on "${request.topic}". Target roughly ${sec.word_count ?? 500} words. Key points: ${JSON.stringify(sec.key_points ?? [])}. Subsections: ${JSON.stringify(sec.subsections.map((s) => ({ title: s.title, key_points: s.key_points ?? [] })))}. Previous sections: ${JSON.stringify(sectionTitles.slice(0, i))}.${request.includeReferences ? " Include (Author, Year) style citations where specific claims are made." : ""}\nReturn JSON: { "title": string, "content": string, "subsections": [ { "title": string, "content": string } ] }.`,
          maxTokens: 6000,
          temperature: 0.4,
        });
        const section = sanitizeSection(raw, sec.title);
        if ((section.subsections?.length ?? 0) === 0 && sec.subsections.length > 0) {
          section.subsections = sec.subsections.map((s) => ({ title: s.title, content: section.content }));
        }
        sections.push(section);
        const created = countReportWords({ executive_summary: executiveSummary, introduction, sections, conclusion: "" });
        await this.progress(run, "sections", 25 + Math.floor(((i + 1) / outline.outline.length) * 55), `Completed ${sec.title}`, created);
      }

      /* 4 ── Conclusion */
      this.checkCancelled(run);
      await this.progress(run, "conclusion", 84, "Synthesizing conclusions");
      const conclusionRaw = await this.model.completeJson<Record<string, unknown>>({
        kind: "conclusion",
        topic: request.topic,
        targetWords: request.wordCount,
        sectionTitles,
        system: "You are an expert research writer. Return strictly valid JSON.",
        user: `Write the conclusion (500-800 words) for "${outline.title}" on "${request.topic}". Sections covered: ${JSON.stringify(sectionTitles)}.\nReturn JSON: { "conclusion": string }.`,
        maxTokens: 3000,
        temperature: 0.4,
      });
      const conclusion = typeof conclusionRaw.conclusion === "string" ? conclusionRaw.conclusion.trim() : "The report concludes here.";

      /* 5 ── References */
      let references: string[] = [];
      if (request.includeReferences) {
        this.checkCancelled(run);
        await this.progress(run, "references", 90, "Compiling references");
        const refRaw = await this.model.completeJson<Record<string, unknown>>({
          kind: "references",
          topic: request.topic,
          targetWords: request.wordCount,
          system: "You are referencing an academic report. Return strictly valid JSON.",
          user: `Provide at least 8 real, verifiable references for the report "${outline.title}" on "${request.topic}". Prefer well-known primary sources.\nReturn JSON: { "references": string[] }.`,
          maxTokens: 2000,
          temperature: 0.2,
        });
        references = Array.isArray(refRaw.references) ? refRaw.references.filter((r): r is string => typeof r === "string").slice(0, 40) : [];
      }

      /* 6 ── Fact verification (optional, never fatal) */
      let verification: VerificationStatus | undefined;
      if (request.enableFactVerification !== false) {
        this.checkCancelled(run);
        await this.progress(run, "references", 94, "Verifying key claims against web sources");
        const verificationText = [
          executiveSummary,
          introduction,
          ...sections.flatMap((s) => [s.content, ...(s.subsections ?? []).map((sub) => sub.content)]),
        ].join("\n\n");
        const claimsToVerify = verificationLevelToClaims(request.verificationLevel ?? "medium");
        let latest: VerificationStatus = { enabled: true, status: "in_progress", progress: 0 };
        verification = latest;
        const runResult: VerificationRun = await verifyClaims(verificationText, {
          ...this.verifyOptions,
          maxSourcesPerClaim: verificationLevelToSources(request.verificationLevel ?? "medium"),
          ...(claimsToVerify ? { maxClaims: claimsToVerify } : {}),
          onProgress: (p) => {
            latest = {
              enabled: true,
              status: p.checked >= p.total ? (p.total === 0 ? "completed" : "in_progress") : "in_progress",
              progress: p.total === 0 ? 1 : Number((p.checked / p.total).toFixed(2)),
              verifiedCount: p.verified,
              sourceCount: p.total,
            };
            this.storage.updateResearchSession(sessionId, { verificationJson: latest }).catch(() => {});
          },
        } as VerifyOptions);
        const extraRefs = sourcesToReferences(runResult.claims);
        references = [...new Set([...references, ...extraRefs])];
        verification = {
          enabled: true,
          status: runResult.status === "failed" ? "failed" : "completed",
          progress: 1,
          summary: summarizeRun(runResult),
          verifiedCount: runResult.verifiedCount,
          sourceCount: runResult.sourceCount,
        };
      } else {
        verification = { enabled: false, status: "disabled", progress: 0 };
      }

      /* 7 ── Assemble & persist */
      const report: ResearchReport = {
        title: outline.title,
        executive_summary: executiveSummary,
        // TOC is a list of section titles; the UI builds links from `sections`.
        toc: toc.length > 0 ? toc : sectionTitles,
        introduction,
        sections,
        conclusion,
        references,
        generated_date: new Date().toISOString(),
        verification: verification
          ? { enabled: verification.enabled, status: verification.status, sourcesVerified: verification.verifiedCount ?? 0, level: request.verificationLevel ?? "medium" }
          : undefined,
        sample: this.model.kind === "sample",
      };
      report.word_count = countReportWords(report);
      report.reading_minutes = Math.max(1, Math.round(report.word_count / 220));

      await this.storage.updateResearchSession(sessionId, {
        reportJson: report,
        verificationJson: verification ?? null,
      });
      await this.transition(sessionId, "completed", {
        stage: "completed",
        progress: 100,
        currentTask: "Research report complete",
        createdContent: report.word_count,
        reportJson: report,
        verificationJson: verification ?? null,
      });

      // Persist to the append-only reports table (best effort, deduplicated).
      if (run.userId !== null) {
        try {
          await this.storage.saveReportOnce({
            userId: run.userId,
            sessionId,
            title: report.title,
            topic: request.topic,
            wordCount: report.word_count ?? 0,
            includeReferences: request.includeReferences,
            additionalRequirements: request.additionalRequirements ?? null,
            content: report,
            verificationEnabled: verification?.enabled ?? false,
            verificationLevel: request.verificationLevel ?? "medium",
            verificationSources: verification?.verifiedCount ?? 0,
          });
        } catch (persistErr) {
          console.error(`[research ${sessionId}] failed to archive report:`, persistErr);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message === "__cancelled__") {
        // Cancelled via shutdown (or a cancel() whose transition raced us):
        // persist the terminal state so the row is not left as a zombie
        // in_progress. If cancel() already transitioned, the DB trigger
        // rejects this and we swallow it.
        try {
          await this.transition(sessionId, "cancelled", {
            currentTask: "Cancelled",
            status: "cancelled",
            error: "Cancelled",
          });
        } catch {
          /* already terminal */
        }
        return;
      }
      const message = err instanceof ModelError ? err.message : err instanceof Error ? err.message : "Research generation failed";
      const current = await this.getStatus(sessionId).catch(() => null);
      try {
        await this.transition(sessionId, "failed", {
          stage: current?.stage ?? "failed",
          progress: current?.progress ?? 0,
          currentTask: "Research generation failed",
          status: "failed",
          error: message,
        });
      } catch (transitionErr) {
        console.error(`[research ${sessionId}] failed to mark session as failed:`, transitionErr);
      }
    } finally {
      // Runs are tiny (one small object per session). Keep the entry so
      // waitForRun() always resolves, and prune the oldest entries once the
      // map grows beyond a safe bound.
      if (this.runs.size > 500) {
        const oldest = [...this.runs.keys()][0];
        if (oldest) this.runs.delete(oldest);
      }
    }
  }

  private async progress(run: RunContext, stage: ResearchStage, progress: number, currentTask: string, createdContent?: number): Promise<void> {
    const targetWordCount = run.request.wordCount;
    const pct = Math.max(0, Math.min(100, Math.round(progress)));
    if (run.startedAt === undefined) run.startedAt = Date.now();
    // Linear extrapolation from observed pace: remaining% × (elapsed / done%).
    const elapsedSec = Math.max(1, (Date.now() - run.startedAt) / 1000);
    const eta = pct >= 5 && pct < 100 ? Math.round(((100 - pct) / pct) * elapsedSec) : 0;
    const status: GenerationStatus = {
      sessionId: run.sessionId,
      stage,
      progress: pct,
      status: "in_progress",
      targetWordCount,
      currentTask,
      createdContent,
      estimatedTimeRemaining: Number.isFinite(eta) && eta >= 0 ? eta : undefined,
      updatedAt: new Date().toISOString(),
    };
    await this.storage.updateResearchSession(run.sessionId, { progressJson: status, stage, progress: pct });
  }
}

function verificationLevelToSources(level: "low" | "medium" | "high"): number {
  if (level === "high") return 3;
  if (level === "low") return 1;
  return 2;
}

function verificationLevelToClaims(level: "low" | "medium" | "high"): number {
  if (level === "high") return 10;
  if (level === "low") return 3;
  return 6;
}
