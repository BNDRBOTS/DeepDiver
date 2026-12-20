/**
 * Scraper pipeline: scrape → transform → pseudocode → render.
 *
 * One instance owns its own session map, which keeps tests isolated and
 * prevents cross-tenant session access (a session is always bound to the
 * authenticated user id at creation).
 */
import { randomUUID } from "node:crypto";
import { scrape as scrapeUrl, closeSharedBrowser } from "./webScraper";
import { transform as applyTransform } from "./transformer";
import { generatePseudocode, type PseudocodeOptions, type PseudocodeResult } from "./pseudocodeGenerator";
import { AutoSummarizer } from "../autoSummarizer";
import { TaskLogger } from "../taskLogger";
import {
  escapeHtml,
} from "./html";
import type {
  ScraperConfig,
  ScrapingResult,
  TransformationOperation,
  TransformationResult,
} from "./types";

export interface RenderingOptions {
  transformationId: string;
  format?: "html" | "markdown" | "text" | "json";
  includeOriginalData?: boolean;
}

export interface RenderingResult {
  transformationId: string;
  format: string;
  renderedContent: string;
  includesOriginalData: boolean;
  timestamps: { start: number; end: number; duration: number };
  error?: { message: string; code?: string };
}

/** Legacy fallback for rendering results (exported for compatibility). */
export const DEFAULT_RENDERING_RESULT: RenderingResult = {
  transformationId: "",
  format: "text",
  renderedContent: "",
  includesOriginalData: false,
  timestamps: { start: 0, end: 0, duration: 0 },
};

export type JobKind = "scrape" | "transform" | "pseudocode" | "render";

export interface ScrapeJob {
  kind: JobKind;
  status: "pending" | "processing" | "completed" | "failed";
  queuedAt: number;
  startedAt?: number;
  completedAt?: number;
  url?: string;
  error?: string;
}

export interface PipelineSession {
  id: string;
  userId: number | null;
  createdAt: number;
  jobs: Map<string, ScrapeJob>;
  results: Map<string, unknown>;
  inProgress: boolean;
  completed: boolean;
}

export interface ScraperDeps {
  allowPrivateHosts?: boolean;
  forceStatic?: boolean;
  chromiumPath?: string | null;
  maxSessions?: number;
}

const scraperSummarizer = new AutoSummarizer();
const taskLog = new TaskLogger();

export class ScraperError extends Error {
  constructor(public readonly status: number, message: string, public readonly code: string) {
    super(message);
    this.name = "ScraperError";
  }
}

export class ScraperService {
  private sessions = new Map<string, PipelineSession>();
  private readonly maxSessions: number;
  private readonly deps: ScraperDeps;

  constructor(deps: ScraperDeps = {}) {
    this.deps = deps;
    this.maxSessions = deps.maxSessions ?? 200;
  }

  /** Create a session owned by userId (null only for internal/system use). */
  initSession(userId: number | null = null): string {
    const id = randomUUID();
    // Evict the oldest session when at capacity.
    if (this.sessions.size >= this.maxSessions) {
      const oldest = [...this.sessions.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
      if (oldest) this.sessions.delete(oldest.id);
    }
    this.sessions.set(id, {
      id,
      userId,
      createdAt: Date.now(),
      jobs: new Map(),
      results: new Map(),
      inProgress: false,
      completed: false,
    });
    return id;
  }

  /** Fetch a session, enforcing ownership. */
  private getOwnedSession(sessionId: string, userId: number | null): PipelineSession {
    const session = this.sessions.get(sessionId);
    if (!session) throw new ScraperError(404, "Scraping session not found", "session_not_found");
    if (userId !== null && session.userId !== userId) {
      throw new ScraperError(404, "Scraping session not found", "session_not_found");
    }
    return session;
  }

  enqueueScrape(sessionId: string, userId: number | null, url: string, config: ScraperConfig): string {
    const session = this.getOwnedSession(sessionId, userId);
    const id = `scrape_${randomUUID()}`;
    session.jobs.set(id, { kind: "scrape", status: "pending", queuedAt: Date.now(), url });
    session.results.set(`__pending_scrape__${id}`, { url, config });
    session.completed = false;
    return id;
  }

  async runScrapeJob(sessionId: string, jobId: string): Promise<ScrapingResult> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new ScraperError(404, "Scraping session not found", "session_not_found");
    const job = session.jobs.get(jobId);
    if (!job) throw new ScraperError(404, "Job not found", "job_not_found");
    const pending = session.results.get(`__pending_scrape__${jobId}`) as { url: string; config: ScraperConfig } | undefined;
    if (!pending) throw new ScraperError(400, "Job has no payload", "job_invalid");
    job.status = "processing";
    job.startedAt = Date.now();
    try {
      const result = await taskLog.track(jobId, `scrape ${pending.url}`, () =>
        scrapeUrl(pending.url, pending.config, {
          allowPrivateHosts: this.deps.allowPrivateHosts,
          forceStatic: this.deps.forceStatic,
          chromiumPath: this.deps.chromiumPath,
        }),
      );
      // A short human-readable digest travels with every result.
      result.summary = scraperSummarizer.summarize(result);
      session.results.set(jobId, result);
      session.results.delete(`__pending_scrape__${jobId}`);
      job.status = "completed";
      job.completedAt = Date.now();
      return result;
    } catch (err) {
      job.status = "failed";
      job.completedAt = Date.now();
      job.error = err instanceof Error ? err.message : "Scrape failed";
      throw err;
    }
  }

  /** Execute a scrape immediately (used by the HTTP API). */
  async scrapeNow(sessionId: string, userId: number | null, url: string, config: ScraperConfig): Promise<{ jobId: string; result: ScrapingResult }> {
    const jobId = this.enqueueScrape(sessionId, userId, url, config);
    const result = await this.runScrapeJob(sessionId, jobId);
    return { jobId, result };
  }

  latestResultOfKind(session: PipelineSession, type: "scrape" | "transform" | "pseudocode" | "render"): { id: string; value: unknown } | null {
    const candidates = [...session.jobs.entries()]
      .filter(([, job]) => job.kind === type && job.status === "completed")
      .map(([id, job]) => ({ id, completedAt: job.completedAt ?? 0 }))
      .sort((a, b) => b.completedAt - a.completedAt);
    if (candidates.length === 0) return null;
    const top = candidates[0];
    if (!session.results.has(top.id)) return null;
    return { id: top.id, value: session.results.get(top.id) };
  }

  async transform(sessionId: string, userId: number | null, operations: TransformationOperation[]): Promise<{ jobId: string; results: TransformationResult[] }> {
    const session = this.getOwnedSession(sessionId, userId);
    const source = this.latestResultOfKind(session, "scrape");
    if (!source) throw new ScraperError(409, "Scrape a page before transforming its content", "no_scrape_result");
    const scraped = source.value as ScrapingResult;
    const jobId = `transform_${randomUUID()}`;
    const job: ScrapeJob = { kind: "transform", status: "processing", queuedAt: Date.now(), startedAt: Date.now() };
    session.jobs.set(jobId, job);
    const results: TransformationResult[] = [];
    await taskLog.track(jobId, `transform ${operations.length} operation(s)`, async () => {
      for (const op of operations) {
        results.push(await applyTransform(scraped, op));
      }
    });
    session.results.set(jobId, results);
    job.status = "completed";
    job.completedAt = Date.now();
    session.completed = true;
    return { jobId, results };
  }

  pseudocode(sessionId: string, userId: number | null, options: PseudocodeOptions): { jobId: string; results: PseudocodeResult[] } {
    const session = this.getOwnedSession(sessionId, userId);
    const source = this.latestResultOfKind(session, "transform");
    if (!source) throw new ScraperError(409, "Run a transformation before generating pseudocode", "no_transform_result");
    const transforms = (Array.isArray(source.value) ? source.value : [source.value]) as TransformationResult[];
    const jobId = `pseudocode_${randomUUID()}`;
    taskLog.start(jobId, `pseudocode ${transforms.length} transformation(s)`);
    session.jobs.set(jobId, { kind: "pseudocode", status: "completed", queuedAt: Date.now(), startedAt: Date.now(), completedAt: Date.now() });
    taskLog.complete(jobId);
    const results = transforms.map((t, i) => generatePseudocode(t, options, source.id ? `${source.id}#${i}` : undefined));
    session.results.set(jobId, results);
    return { jobId, results };
  }

  render(sessionId: string, userId: number | null, options: RenderingOptions): { jobId: string; result: RenderingResult } {
    const session = this.getOwnedSession(sessionId, userId);
    const start = Date.now();
    const transformationData = session.results.get(options.transformationId);
    if (transformationData === undefined) {
      throw new ScraperError(404, "Transformation not found in this session", "transformation_not_found");
    }
    const format = options.format ?? "text";
    const includeOriginal = options.includeOriginalData === true;
    let rendered = "";
    if (format === "json") {
      rendered = JSON.stringify({ rendered: transformationData, ...(includeOriginal ? { original: this.findSource(session, options.transformationId) } : {}) }, null, 2);
    } else if (format === "html") {
      const safe = escapeHtml(JSON.stringify(transformationData, null, 2));
      rendered = `<pre class="rendered-content">${safe}</pre>`;
      if (includeOriginal) {
        rendered += `<pre class="original-data">${escapeHtml(JSON.stringify(this.findSource(session, options.transformationId), null, 2))}</pre>`;
      }
    } else if (format === "markdown") {
      rendered = `# Rendered content\n\n\`\`\`json\n${JSON.stringify(transformationData, null, 2)}\n\`\`\`\n`;
      if (includeOriginal) {
        rendered += `\n## Original data\n\n\`\`\`json\n${JSON.stringify(this.findSource(session, options.transformationId), null, 2)}\n\`\`\`\n`;
      }
    } else {
      rendered = typeof transformationData === "string" ? transformationData : JSON.stringify(transformationData, null, 2);
      if (includeOriginal) rendered += `\n\n--- Original data ---\n\n${JSON.stringify(this.findSource(session, options.transformationId), null, 2)}`;
    }
    const jobId = `render_${randomUUID()}`;
    taskLog.start(jobId, `render as ${format}`);
    const result: RenderingResult = {
      transformationId: options.transformationId,
      format,
      renderedContent: rendered,
      includesOriginalData: includeOriginal,
      timestamps: { start, end: Date.now(), duration: Date.now() - start },
    };
    session.jobs.set(jobId, { kind: "render", status: "completed", queuedAt: start, startedAt: start, completedAt: Date.now() });
    session.results.set(jobId, result);
    taskLog.complete(jobId);
    return { jobId, result };
  }

  private findSource(session: PipelineSession, transformationId: string): unknown {
    const transformSource = this.latestResultOfKind(session, "transform");
    if (transformSource && transformSource.id === transformationId) {
      const scrape = this.latestResultOfKind(session, "scrape");
      return scrape?.value ?? null;
    }
    const scrape = this.latestResultOfKind(session, "scrape");
    return scrape?.id === transformationId ? scrape.value : null;
  }

  status(sessionId: string, userId: number | null): Record<string, unknown> {
    const session = this.getOwnedSession(sessionId, userId);
    const counts = { pending: 0, processing: 0, completed: 0, failed: 0, total: session.jobs.size };
    for (const job of session.jobs.values()) counts[job.status]++;
    return {
      sessionId: session.id,
      completed: session.completed,
      createdAt: session.createdAt,
      tasks: counts,
      log: { counts: taskLog.counts(), recent: taskLog.list().slice(-10) },
      taskList: [...session.jobs.entries()].map(([id, job]) => ({
        id,
        type: job.kind,
        status: job.status,
        queued: job.queuedAt,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
        error: job.error,
      })),
    };
  }

  progress(sessionId: string, userId: number | null): Record<string, unknown> {
    const session = this.getOwnedSession(sessionId, userId);
    const status = this.status(sessionId, userId);
    const results: Record<string, unknown> = {};
    for (const kind of ["scrape", "transform", "pseudocode", "render"] as const) {
      const latest = this.latestResultOfKind(session, kind);
      if (latest) results[kind] = latest.value;
    }
    return { ...status, results };
  }

  /* ── Legacy method names (same semantics, session-scoped) ──────────────
   * The original module exported these as free functions over one global
   * session map. They are methods here so each service instance stays
   * isolated; they resolve ownership from the session itself and are for
   * in-process callers only (HTTP routes never expose them).
   */

  /** Legacy alias for enqueueScrape. */
  queueScrapingTask(sessionId: string, url: string, config: ScraperConfig = {}): string {
    const session = this.sessions.get(sessionId);
    if (!session) throw new ScraperError(404, "Scraping session not found", "session_not_found");
    return this.enqueueScrape(sessionId, session.userId, url, config);
  }

  /** Legacy alias: stores a transform job that runs against the latest scrape. */
  queueTransformationTask(sessionId: string, transformations: TransformationOperation[]): string {
    const session = this.sessions.get(sessionId);
    if (!session) throw new ScraperError(404, "Scraping session not found", "session_not_found");
    const jobId = `transform_${randomUUID()}`;
    session.jobs.set(jobId, { kind: "transform", status: "pending", queuedAt: Date.now() });
    session.results.set(`__pending_transform__${jobId}`, transformations);
    return jobId;
  }

  /** Legacy alias: stores a pseudocode job. */
  queuePseudocodeTask(sessionId: string, options: PseudocodeOptions = {}): string {
    const session = this.sessions.get(sessionId);
    if (!session) throw new ScraperError(404, "Scraping session not found", "session_not_found");
    const jobId = `pseudocode_${randomUUID()}`;
    session.jobs.set(jobId, { kind: "pseudocode", status: "pending", queuedAt: Date.now() });
    session.results.set(`__pending_pseudocode__${jobId}`, options);
    return jobId;
  }

  /** Legacy alias: stores a render job. */
  queueRenderingTask(sessionId: string, options: RenderingOptions): string {
    const session = this.sessions.get(sessionId);
    if (!session) throw new ScraperError(404, "Scraping session not found", "session_not_found");
    const jobId = `render_${randomUUID()}`;
    session.jobs.set(jobId, { kind: "render", status: "pending", queuedAt: Date.now() });
    session.results.set(`__pending_render__${jobId}`, options);
    return jobId;
  }

  /** Legacy alias: run every pending job for a session, oldest first. */
  async processAllTasks(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new ScraperError(404, "Scraping session not found", "session_not_found");
    if (session.inProgress) return;
    session.inProgress = true;
    try {
      const pending = [...session.jobs.entries()]
        .filter(([, job]) => job.status === "pending")
        .sort((a, b) => a[1].queuedAt - b[1].queuedAt);
      for (const [jobId, job] of pending) {
        try {
          if (job.kind === "scrape") {
            await this.runScrapeJob(sessionId, jobId);
          } else if (job.kind === "transform") {
            const ops = session.results.get(`__pending_transform__${jobId}`) as TransformationOperation[] | undefined;
            if (!ops) throw new ScraperError(400, "Job has no payload", "job_invalid");
            const source = this.latestResultOfKind(session, "scrape");
            if (!source) throw new ScraperError(409, "No scrape result available for transformation", "no_scrape_result");
            job.status = "processing";
            job.startedAt = Date.now();
            const results: TransformationResult[] = [];
            for (const op of ops) results.push(await applyTransform(source.value as ScrapingResult, op));
            session.results.set(jobId, results);
            session.results.delete(`__pending_transform__${jobId}`);
            job.status = "completed";
            job.completedAt = Date.now();
          } else if (job.kind === "pseudocode") {
            const options = (session.results.get(`__pending_pseudocode__${jobId}`) as PseudocodeOptions | undefined) ?? {};
            const { results } = this.pseudocode(sessionId, session.userId, options);
            session.results.set(jobId, results);
            session.results.delete(`__pending_pseudocode__${jobId}`);
            const entry = session.jobs.get(jobId);
            if (entry) {
              entry.status = "completed";
              entry.completedAt = Date.now();
            }
          } else if (job.kind === "render") {
            const options = session.results.get(`__pending_render__${jobId}`) as RenderingOptions | undefined;
            if (!options) throw new ScraperError(400, "Job has no payload", "job_invalid");
            const { result } = this.render(sessionId, session.userId, options);
            session.results.set(jobId, result);
            session.results.delete(`__pending_render__${jobId}`);
            const entry = session.jobs.get(jobId);
            if (entry) {
              entry.status = "completed";
              entry.completedAt = Date.now();
            }
          }
        } catch (err) {
          job.status = "failed";
          job.completedAt = Date.now();
          job.error = err instanceof Error ? err.message : "Job failed";
        }
      }
      session.completed = [...session.jobs.values()].every((j) => j.status === "completed" || j.status === "failed");
    } finally {
      session.inProgress = false;
    }
  }

  /** Legacy alias for status(), resolving the owner from the session. */
  getSessionStatus(sessionId: string): Record<string, unknown> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new ScraperError(404, "Scraping session not found", "session_not_found");
    return this.status(sessionId, session.userId);
  }

  /** Legacy alias for progress(), resolving the owner from the session. */
  getSessionProgress(sessionId: string): Record<string, unknown> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new ScraperError(404, "Scraping session not found", "session_not_found");
    return this.progress(sessionId, session.userId);
  }

  async shutdown(): Promise<void> {
    this.sessions.clear();
    await closeSharedBrowser();
  }
}

export function createScraperService(deps: ScraperDeps = {}): ScraperService {
  return new ScraperService(deps);
}

export default ScraperService;
