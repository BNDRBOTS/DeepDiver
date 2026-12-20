/**
 * Model access layer.
 *
 * `ModelClient` is the single contract the research engine depends on.
 *  - OpenAiModelClient talks to the real Chat Completions API (supports a
 *    custom baseURL so tests can run the actual SDK against a local server).
 *  - SampleModelClient is the explicitly configured sample mode (AI_MODE=sample,
 *    or no model configured at all). It is a deterministic local engine, never
 *    a language model: every report it produces carries `sample: true`, the API
 *    reports `aiMode: "sample"`, and the UI labels the output "Sample output".
 *
 * There is no silent fallback: selection happens once, in server/services.ts,
 * from the validated config, and is reported by /api/health and /api/config.
 */
import OpenAI from "openai";
import { ReportGenerationError } from "./errors";

export interface ModelRequest {
  system: string;
  user: string;
  maxTokens: number;
  temperature?: number;
  /** Structured hints used by the sample engine (never fabricated when omitted). */
  kind: "outline" | "introduction" | "section" | "conclusion" | "references";
  topic?: string;
  targetWords?: number;
  sectionTitle?: string;
  sectionTitles?: string[];
}

export interface ModelClient {
  readonly kind: "openai" | "sample";
  readonly model: string;
  completeJson<T>(request: ModelRequest): Promise<T>;
}

export class ModelError extends Error {
  constructor(message: string, public readonly retryable: boolean) {
    super(message);
    this.name = "ModelError";
  }
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through to fenced-block extraction */
  }
  // Handle ```json … ``` fences or leading prose.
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

export class OpenAiModelClient implements ModelClient {
  readonly kind = "openai" as const;
  readonly model: string;
  private client: OpenAI;

  constructor(options: { apiKey: string; model?: string; baseURL?: string; timeoutMs?: number }) {
    this.model = options.model ?? "gpt-4o";
    this.client = new OpenAI({
      apiKey: options.apiKey,
      ...(options.baseURL ? { baseURL: options.baseURL } : {}),
      timeout: options.timeoutMs ?? 120_000,
      maxRetries: 2,
    });
  }

  async completeJson<T>(request: ModelRequest): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await this.client.chat.completions.create({
          model: this.model,
          messages: [
            { role: "system", content: request.system },
            { role: "user", content: request.user },
          ],
          temperature: request.temperature ?? 0.4,
          response_format: { type: "json_object" },
          max_tokens: request.maxTokens,
        });
        const content = response.choices[0]?.message?.content ?? "";
        if (!content.trim()) throw new ModelError("Model returned an empty response", true);
        return extractJsonObject(content) as T;
      } catch (err) {
        lastError = err;
        const status = (err as { status?: number })?.status;
        const retryable = status === undefined || status === 429 || status >= 500;
        if (!retryable || attempt === 1) {
          throw new ModelError(
            err instanceof Error ? err.message : "Model request failed",
            retryable,
          );
        }
      }
    }
    throw new ModelError(lastError instanceof Error ? lastError.message : "Model request failed", false);
  }
}

/* ── Sample mode (explicitly configured local engine — never a language model) ─ */

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic hash helper exported for tests that assert sample stability. */
export const sampleStableKey = (s: string) => hashString(s);

function cleanTopic(topic: string | undefined): string {
  const t = (topic ?? "").replace(/\s+/g, " ").trim();
  return t.length > 0 ? t : "the requested topic";
}

function sectionCountFor(targetWords: number | undefined): number {
  const words = targetWords && Number.isFinite(targetWords) ? targetWords : 1500;
  return Math.max(4, Math.min(8, Math.ceil(words / 1200)));
}

const SAMPLE_SECTION_TITLES = [
  "Scope and definitions",
  "Key factors",
  "Current evidence and analysis",
  "Open questions and limitations",
  "Practical implications",
  "Looking ahead",
  "Methods and sources",
  "Summary of findings",
];

/**
 * Deterministic sample-mode engine.
 *
 * It runs the same staged pipeline as the live engine (outline → front matter →
 * sections → conclusion → references) but writes its text deterministically in
 * process from the request itself. It makes no claims to be a language model,
 * cites no invented sources, and every report it produces is flagged
 * `sample: true` and labelled as sample output in the API and UI.
 */
export class SampleModelClient implements ModelClient {
  readonly kind = "sample" as const;
  readonly model = "sample-mode";

  async completeJson<T>(request: ModelRequest): Promise<T> {
    const topic = cleanTopic(request.topic);
    const words = request.targetWords ?? 1500;
    switch (request.kind) {
      case "outline": {
        const count = sectionCountFor(words);
        const titles = SAMPLE_SECTION_TITLES.slice(0, count);
        const perSection = Math.max(150, Math.round(words / count));
        return {
          title: `Sample report: ${topic}`,
          outline: titles.map((title) => ({
            title,
            word_count: perSection,
            key_points: [`Sample-mode outline entry for: ${topic}`],
            subsections: [
              { title: `${title}: what to cover`, word_count: Math.round(perSection / 2), key_points: [] },
              { title: `${title}: how a live run would verify it`, word_count: Math.round(perSection / 2), key_points: [] },
            ],
          })),
        } as T;
      }
      case "introduction":
        return {
          executive_summary:
            `Sample mode. This report was produced locally without a language model, as a deterministic walkthrough of the research pipeline for: ${topic}. ` +
            `The outline, section, conclusion and reference stages all ran and the result is stored in the research_sessions table. ` +
            `Configure OPENAI_API_KEY (and AI_MODE=live) to replace this sample with a model-written, cited report.`,
          introduction:
            `This run walked the full pipeline for the question "${topic}": planning an outline, drafting front matter and sections, ` +
            `synthesising a conclusion, compiling references and persisting the result. Only the text-writing step was performed by the built-in sample engine rather than a language model, ` +
            `so the wording is illustrative of structure and should not be read as findings.`,
          toc: SAMPLE_SECTION_TITLES.slice(0, sectionCountFor(words)),
        } as T;
      case "section": {
        const title = request.sectionTitle ?? "Section";
        const previous = (request.sectionTitles ?? []).filter((t) => t !== title);
        return {
          title,
          content:
            `**Sample section — ${title}.** DeepDiver's sample engine produced this section in process for the question "${topic}", ` +
            `without calling a language model or retrieving external sources. ` +
            `A live run would use this outline slot to analyse one aspect of the topic${
              previous.length > 0 ? ` in the context of the sections already drafted (${previous.join("; ")})` : ""
            }, attach inline citations, and hand its numeric or attributive claims to the fact-checking stage.`,
          subsections: [
            {
              title: `${title}: what to cover`,
              content:
                `A live run would state the key definitions, evidence and counterpoints for "${title}" as they apply to: ${topic}. ` +
                `This sample subsection exists to exercise nested report rendering (headings, lists and paragraph flow) end to end.`,
            },
            {
              title: `${title}: how a live run would verify it`,
              content:
                `Claims drafted here would be extracted as sentences containing figures, dates or attributions and checked against live sources when fact verification is enabled. ` +
                `No figures are asserted in sample mode.`,
            },
          ],
        } as T;
      }
      case "conclusion":
        return {
          conclusion:
            `The sample pipeline run for "${topic}" reached every stage and persisted its output. ` +
            `Nothing in this report was generated by a language model, and no external sources were consulted. ` +
            `Set OPENAI_API_KEY and AI_MODE=live on the server to produce a real research report for the same question.`,
        } as T;
      case "references":
        return {
          references: [
            `Sample mode: no external sources were retrieved for "${topic}". Configure a live model (OPENAI_API_KEY, AI_MODE=live) to generate citations.`,
          ],
        } as T;
      default:
        throw new ModelError(`Unknown model request kind: ${String((request as { kind?: unknown }).kind)}`, false);
    }
  }
}

/**
 * Select the model client from validated configuration. This is the only place
 * that decides between live and sample mode, and it never downgrades silently:
 *   - aiMode "live"   → OpenAiModelClient (missing key is a hard error)
 *   - aiMode "sample" → SampleModelClient (explicitly configured sample mode)
 */
export function createModelClient(config: {
  aiMode: "live" | "sample";
  openaiApiKey: string | null;
  openaiModel: string;
  baseURL?: string;
}): ModelClient {
  if (config.aiMode === "live") {
    if (!config.openaiApiKey) {
      throw new ReportGenerationError(
        "AI_MODE=live requires OPENAI_API_KEY. Set OPENAI_API_KEY, or set AI_MODE=sample to run the explicitly-configured sample mode.",
      );
    }
    return new OpenAiModelClient({
      apiKey: config.openaiApiKey,
      model: config.openaiModel,
      ...(config.baseURL ? { baseURL: config.baseURL } : {}),
    });
  }
  return new SampleModelClient();
}
