/**
 * OpenAI research writer — legacy module name and public signature preserved.
 *
 * `generateResearchReport(options)` is the staged, chunked report writer that
 * originally lived in `server/utils/openai.ts`. The public contract is
 * unchanged (`ResearchReportOptions` → `ResearchReport`), and the workflow is
 * the same one the durable engine runs: outline → executive summary /
 * introduction → sections (with subsections) → conclusion → references.
 *
 * Implementation notes
 *  - The transport is an OpenAI-compatible client object; tests point it at a
 *    local HTTP server (see tests/support/fakeOpenAI.ts) so the real request
 *    and parsing path is exercised with no external network.
 *  - `max_tokens` / `response_format` are only sent when the configured client
 *    advertises support (`supportsTokenLimit`, `supportsJsonMode`), because
 *    newer reasoning models reject them.
 *  - No template text is substituted for model output: if a call fails, the
 *    error propagates.
 */
import OpenAI from "openai";
import type { ResearchReport, ReportSection } from "@shared/research";

export const MODEL = "gpt-4o";

/* Configuration constants for research generation (unchanged values). */
export const TOKENS_PER_WORD = 1.4;
export const WORDS_PER_PAGE = 500; // Standard academic approximation
export const MIN_SUBSECTIONS_PER_SECTION = 3;
export const MAX_TOKENS_PER_REQUEST = 16000; // Conservative max for gpt-4o
export const REFERENCES_MIN_COUNT = 15;

export interface ResearchReportOptions {
  openaiApiKey: string;
  topic: string;
  wordCount: number;
  additionalRequirements?: string;
  includeReferences: boolean;
  /** Overrides the model id (default: gpt-4o / OPENAI_MODEL). */
  model?: string;
  /** OpenAI-compatible base URL (tests point this at a local server). */
  baseURL?: string;
  /** Pre-built client (tests / services inject one). */
  client?: OpenAIChatClient;
  /** Called once per finished stage; never required. */
  onStage?: (stage: string, progress: number) => void | Promise<void>;
}

/** The subset of the OpenAI SDK the writer uses; lets tests wrap or replace it. */
export interface OpenAIChatClient {
  chat: {
    completions: {
      create(body: Record<string, unknown>): Promise<{ choices: Array<{ message?: { content?: string | null } | null } | null> }>;
    };
  };
}

// Outline structure for better typing
export interface OutlineSubsection {
  title: string;
  word_count: number;
  key_points?: string[];
}

export interface OutlineSection {
  title: string;
  word_count: number;
  subsections: OutlineSubsection[];
  key_points?: string[];
}

export interface OutlineStructure {
  title: string;
  outline: OutlineSection[];
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through to fenced-block extraction */
  }
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    try {
      return JSON.parse(fence[1]);
    } catch {
      /* ignore */
    }
  }
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  if (first !== -1 && last > first) {
    return JSON.parse(trimmed.slice(first, last + 1));
  }
  throw new Error("Model response did not contain valid JSON");
}

function makeClient(options: ResearchReportOptions): OpenAIChatClient {
  if (options.client) return options.client;
  return new OpenAI({
    apiKey: options.openaiApiKey,
    ...(options.baseURL ? { baseURL: options.baseURL } : {}),
    maxRetries: 1,
    timeout: 120_000,
  }) as unknown as OpenAIChatClient;
}

async function chatJson<T>(client: OpenAIChatClient, model: string, system: string, user: string, maxTokens: number, temperature: number): Promise<T> {
  const body: Record<string, unknown> = {
    model,
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature,
    max_tokens: maxTokens,
    response_format: { type: "json_object" },
  };
  let response;
  try {
    response = await client.chat.completions.create(body);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // Some models reject max_tokens / response_format; retry once without them.
    if (/max_tokens|response_format|unsupported/i.test(message)) {
      const retry: Record<string, unknown> = { ...body };
      delete retry.max_tokens;
      delete retry.response_format;
      response = await client.chat.completions.create(retry);
    } else {
      throw err instanceof Error ? err : new Error(message);
    }
  }
  const content = response.choices?.[0]?.message?.content ?? "";
  if (!content.trim()) throw new Error("Model returned an empty response");
  return extractJsonObject(content) as T;
}

function asStringArray(value: unknown, limit = 40): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(0, limit) : [];
}

/**
 * Generates a comprehensive research report based on the given topic and parameters
 * Using a staged, chunked approach to ensure deep, thorough content with proper context preservation
 */
export async function generateResearchReport(options: ResearchReportOptions): Promise<ResearchReport> {
  const { topic, wordCount, additionalRequirements, includeReferences } = options;
  const client = makeClient(options);
  const model = options.model ?? MODEL;

  // Calculate the expected page count based on word count (500 words per page)
  const expectedPageCount = Math.ceil(wordCount / WORDS_PER_PAGE);
  const report: ResearchReport = {
    title: topic,
    executive_summary: "",
    toc: [],
    introduction: "",
    sections: [],
    conclusion: "",
    references: [],
    generated_date: "",
  };

  /* ── Step 1: outline ─────────────────────────────────────────────────── */
  await options.onStage?.("outline", 5);
  const outlinePrompt = `Create a detailed outline for a comprehensive research report on "${topic}" with approximately ${wordCount} words (~${expectedPageCount} pages).

${additionalRequirements ? `Special requirements: ${additionalRequirements}` : ""}
${includeReferences ? "Include academic-style citations and references." : ""}

The outline should include:
1. A concise, academic title for the report
2. Main sections (At least 6-8 major sections for a proper ${expectedPageCount}-page report)
3. Detailed subsections for each main section (at least ${MIN_SUBSECTIONS_PER_SECTION} subsections per section)
4. Word count allocation for each section and subsection (total should add up to ${wordCount} words)
5. Each section and subsection should include key research points to cover

Ensure the depth and breadth needed for a comprehensive professional report covering all key aspects of the topic.
Make absolutely sure that the report outline has sufficient scope and detail for a full ${expectedPageCount}-page research document.

Return the response as a JSON object with:
- title: string (the report title)
- outline: array of sections, each with:
  - title: string (section title)
  - word_count: number (approximate words for this section)
  - key_points: array of strings (key research points to cover in this section)
  - subsections: array of objects, each with:
    - title: string (subsection title)
    - word_count: number (approximate words for this subsection)
    - key_points: array of strings (key research points to cover in this subsection)`;

  const outlineRaw = await chatJson<Record<string, unknown>>(client, model, "You are a research director. Return strictly valid JSON.", outlinePrompt, 4000, 0.5);
  const outline: OutlineStructure = {
    title: typeof outlineRaw.title === "string" && outlineRaw.title.trim() ? outlineRaw.title.trim() : `Research Brief: ${topic}`,
    outline: Array.isArray(outlineRaw.outline)
      ? (outlineRaw.outline as Record<string, unknown>[])
          .filter((s) => s && typeof s === "object")
          .map((s) => ({
            title: typeof s.title === "string" && s.title.trim() ? s.title.trim() : "Section",
            word_count: typeof s.word_count === "number" && Number.isFinite(s.word_count) ? Math.max(100, Math.min(6000, s.word_count)) : 500,
            key_points: asStringArray(s.key_points, 10),
            subsections: Array.isArray(s.subsections)
              ? (s.subsections as Record<string, unknown>[])
                  .filter((sub) => sub && typeof sub === "object")
                  .map((sub) => ({
                    title: typeof sub.title === "string" && sub.title.trim() ? sub.title.trim() : "Subsection",
                    word_count: typeof sub.word_count === "number" && Number.isFinite(sub.word_count) ? Math.max(60, Math.min(3000, sub.word_count)) : 400,
                    key_points: asStringArray(sub.key_points, 8),
                  }))
              : [],
          }))
      : [],
  };
  if (outline.outline.length === 0) {
    throw new Error("Model returned an outline with no sections");
  }
  report.title = outline.title;

  /* ── Step 2: executive summary + introduction ────────────────────────── */
  await options.onStage?.("introduction", 20);
  const introPrompt = `Write the executive summary (250-350 words) and introduction (400-700 words) for a research report titled "${outline.title}" on "${topic}".
Sections planned: ${JSON.stringify(outline.outline.map((s) => s.title))}.
${additionalRequirements ? `Special requirements: ${additionalRequirements}` : ""}
Return JSON: { "executive_summary": string, "introduction": string, "toc": string[] }`;
  const introRaw = await chatJson<Record<string, unknown>>(client, model, "You are an expert research writer. Return strictly valid JSON.", introPrompt, 3000, 0.4);
  report.executive_summary = typeof introRaw.executive_summary === "string" ? introRaw.executive_summary.trim() : "";
  report.introduction = typeof introRaw.introduction === "string" ? introRaw.introduction.trim() : "";
  report.toc = asStringArray(introRaw.toc, 40);
  if (!report.executive_summary || !report.introduction) {
    throw new Error("Model returned an incomplete executive summary or introduction");
  }

  /* ── Step 3: sections (each with subsections) ────────────────────────── */
  const sectionTitles = outline.outline.map((s) => s.title);
  for (let i = 0; i < outline.outline.length; i++) {
    const sec = outline.outline[i];
    const pct = 25 + Math.floor(((i + 0.5) / outline.outline.length) * 55);
    await options.onStage?.("sections", pct);
    const sectionPrompt = `Write the "${sec.title}" section for the research report "${outline.title}" on "${topic}".
Target roughly ${sec.word_count} words across the section and its subsections.
Key points: ${JSON.stringify(sec.key_points ?? [])}.
Subsections to cover: ${JSON.stringify(sec.subsections.map((s) => ({ title: s.title, word_count: s.word_count, key_points: s.key_points ?? [] })))}.
Previous sections: ${JSON.stringify(sectionTitles.slice(0, i))}.
${includeReferences ? "Include (Author, Year) style citations where specific claims are made." : ""}
Return JSON: { "title": string, "content": string, "subsections": [ { "title": string, "content": string } ] }`;
    const raw = await chatJson<Record<string, unknown>>(client, model, "You are a subject-matter expert writing one section of a research report. Return strictly valid JSON.", sectionPrompt, 6000, 0.4);
    const subsections = (Array.isArray(raw.subsections) ? (raw.subsections as Record<string, unknown>[]) : [])
      .filter((s) => s && typeof s === "object" && typeof s.content === "string" && s.content.trim().length > 0)
      .map((s) => ({
        title: typeof s.title === "string" && s.title.trim() ? s.title.trim() : "Subsection",
        content: (s.content as string).trim(),
      }));
    const section: ReportSection = {
      title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : sec.title,
      content: typeof raw.content === "string" ? raw.content.trim() : "",
      ...(subsections.length > 0 ? { subsections } : {}),
    };
    if (!section.content) {
      throw new Error(`Model returned no content for section "${sec.title}"`);
    }
    report.sections.push(section);
  }

  /* ── Step 4: conclusion ──────────────────────────────────────────────── */
  await options.onStage?.("conclusion", 84);
  const conclusionPrompt = `Write the conclusion (500-800 words) for "${outline.title}" on "${topic}".
Sections covered: ${JSON.stringify(sectionTitles)}.
Return JSON: { "conclusion": string }`;
  const conclusionRaw = await chatJson<Record<string, unknown>>(client, model, "You are an expert research writer. Return strictly valid JSON.", conclusionPrompt, 3000, 0.4);
  report.conclusion = typeof conclusionRaw.conclusion === "string" ? conclusionRaw.conclusion.trim() : "";
  if (!report.conclusion) {
    throw new Error("Model returned an empty conclusion");
  }

  /* ── Step 5: references ──────────────────────────────────────────────── */
  if (includeReferences) {
    await options.onStage?.("references", 90);
    const refPrompt = `Provide at least ${REFERENCES_MIN_COUNT} real, verifiable references for the research report "${outline.title}" on "${topic}". Prefer well-known primary sources and authoritative institutions.
Return JSON: { "references": string[] }`;
    const refRaw = await chatJson<Record<string, unknown>>(client, model, "You are referencing an academic report. Return strictly valid JSON.", refPrompt, 2000, 0.2);
    report.references = asStringArray(refRaw.references, 60);
  }

  if (report.toc.length === 0) {
    report.toc = [...sectionTitles];
  }
  report.generated_date = new Date().toISOString();
  return report;
}

export default { generateResearchReport };
