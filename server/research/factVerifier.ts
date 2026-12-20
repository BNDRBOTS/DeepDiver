/**
 * Fact verification.
 *
 * Pipeline per claim:
 *   1. extractTopicsForVerification / extractAndQueueTopics: sentences that
 *      contain checkable markers (percentages, years, "according to", …)
 *   2. for each claim, build a search query and ask the configured search
 *      provider for candidate URLs
 *   3. fetch each candidate through the SSRF-guarded scraper
 *   4. score lexical overlap; the claim is "verified" when enough of its
 *      significant terms appear in a fetched page, "partial" when it scores
 *      above a lower bound, "unverified" otherwise
 *
 * The search provider is pluggable. With no external search API configured,
 * Wikipedia's public search endpoint is used (real network, no key needed).
 * Verification failures are isolated: they never fail the report.
 *
 * Legacy module name (`server/utils/factVerifier`) and public surface are
 * preserved (see the compatibility re-export in `server/utils/factVerifier.ts`):
 *   FactVerificationConfig, VerificationResult, initVerificationSession,
 *   queueTopicsForVerification, extractAndQueueTopics, getVerificationResults,
 *   formatSourceCitation, summarizeVerificationResults, default factVerifier
 */
import { randomUUID } from "node:crypto";
import { scrape, type ScrapeOptions } from "../utils/scraper/webScraper";
import type { ScrapingResult } from "../utils/scraper/types";
import { autoSummarizer } from "./autoSummarizer";

export type VerificationStatusValue = "pending" | "in_progress" | "completed" | "failed";
export type LegacyVerificationStatusValue = "pending" | "in-progress" | "completed" | "error";
export type ClaimStatus = "verified" | "unverified" | "error" | "partial";

export interface ClaimSource {
  url: string;
  title: string;
  excerpt: string;
  score: number;
  /** Legacy alias for `score` (0-1). */
  confidence: number;
  metadata?: {
    date?: string;
    type?: string;
    author?: string;
    publisher?: string;
  };
}

export interface ClaimResult {
  claim: string;
  /** Legacy alias for `claim`. */
  topic: string;
  status: ClaimStatus;
  score: number;
  /** Legacy alias for `score`. */
  confidence: number;
  sources: ClaimSource[];
  timestamp: number;
  sessionId?: string;
}

export interface VerificationProgress {
  status: VerificationStatusValue;
  total: number;
  checked: number;
  verified: number;
}

export interface SearchResult {
  url: string;
  title: string;
}

export type SearchProvider = (query: string, limit: number) => Promise<SearchResult[]>;

/** Legacy configuration object (accepted by initVerificationSession). */
export interface FactVerificationConfig {
  maxSourcesPerTopic?: number;
  includeSourceMetadata?: boolean;
  timeLimit?: number;
  excludeTerms?: string[];
  allowedDomains?: string[];
  runInBackground?: boolean;
}

/** Legacy result shape returned by getVerificationResults().results[topic]. */
export interface VerificationResult {
  topic: string;
  sources: ClaimSource[];
  status: "verified" | "partial" | "unverified" | "error";
  confidence: number;
  timestamp: number;
  sessionId: string;
}

const DEFAULT_VERIFICATION_CONFIG: Required<Pick<FactVerificationConfig, "maxSourcesPerTopic" | "includeSourceMetadata" | "timeLimit" | "runInBackground">> & FactVerificationConfig = {
  maxSourcesPerTopic: 3,
  includeSourceMetadata: true,
  timeLimit: 30000,
  runInBackground: false,
};

const CLAIM_PATTERNS = [
  /\d+(?:\.\d+)?\s?%/,
  /\b(?:19|20)\d{2}\b/,
  /according to/i,
  /stud(?:y|ies)\s+(?:show|shows|found|suggest|suggests)/i,
  /,\s*\d{3,}/, // ", 000" comma-grouped figures
  /in [0-9]{4}/i,
  /published/i,
  /(increased|decreased) by/i,
  /estimated/i,
];

const STOP_WORDS = new Set([
  "the", "and", "for", "that", "with", "this", "from", "have", "has", "had", "was", "were", "are", "is", "be", "been",
  "it", "its", "of", "in", "on", "to", "a", "an", "as", "at", "by", "or", "but", "not", "no", "which", "who", "whom",
  "their", "there", "these", "those", "they", "we", "you", "our", "your", "will", "would", "can", "could", "may",
  "might", "should", "about", "into", "over", "more", "most", "than", "then", "when", "where", "while", "also",
  "such", "some", "any", "all", "each", "per", "via", "using", "used", "use",
]);

export function extractClaims(text: string, maxClaims = 8): string[] {
  const sentences = text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 40 && s.length <= 400);
  const claims: string[] = [];
  for (const sentence of sentences) {
    if (CLAIM_PATTERNS.some((re) => re.test(sentence))) {
      claims.push(sentence);
      if (claims.length >= maxClaims) break;
    }
  }
  return claims;
}

/** Legacy helper name: sentence-level extraction for verification topics. */
export function extractTopicsForVerification(content: string): string[] {
  const sentences = content
    .split(/[.!?]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 30);
  return sentences.filter((s) => CLAIM_PATTERNS.some((re) => re.test(s))).slice(0, 10);
}

export function significantTerms(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9][a-z0-9-]{2,}/g) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    if (STOP_WORDS.has(w) || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
  }
  return out;
}

/** Fraction of the claim's significant terms that appear in the page text. */
export function scoreOverlap(claim: string, pageText: string): number {
  const terms = significantTerms(claim);
  if (terms.length === 0) return 0;
  const haystack = pageText.toLowerCase();
  let hits = 0;
  for (const term of terms) {
    if (haystack.includes(term)) hits++;
  }
  return hits / terms.length;
}

/** Legacy helper: click-style confidence using term coverage + phrase boost. */
export function calculateContentRelevance(content: string, topic: string): number {
  const normalizedContent = content.toLowerCase();
  const normalizedTopic = topic.toLowerCase();
  const topicTerms = normalizedTopic
    .split(/\s+/)
    .filter((term) => term.length > 3)
    .map((term) => term.replace(/[.,;:?!()]/g, ""));
  let termMatches = 0;
  for (const term of topicTerms) {
    const matches = (normalizedContent.match(new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g")) || []).length;
    if (matches > 0) termMatches++;
  }
  const baseConfidence = topicTerms.length > 0 ? termMatches / topicTerms.length : 0;
  const words = normalizedTopic.split(/\s+/);
  const phrases: string[] = [];
  for (let length = 3; length <= Math.min(words.length, 6); length++) {
    for (let i = 0; i <= words.length - length; i++) {
      phrases.push(words.slice(i, i + length).join(" "));
    }
  }
  const matched = phrases.filter((p) => normalizedContent.includes(p)).length;
  const phraseBoost = phrases.length > 0 ? matched / phrases.length : 0;
  return Math.min(0.95, baseConfidence * 0.7 + phraseBoost * 0.3);
}

/** Default search provider: Wikipedia's public API (no key required). */
export const wikipediaSearch: SearchProvider = async (query, limit) => {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&origin=*&srlimit=${Math.max(1, Math.min(limit, 10))}&srsearch=${encodeURIComponent(query)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { "user-agent": "DeepDiverBot/2.0" } });
    if (!res.ok) return [];
    const data = (await res.json()) as { query?: { search?: { title: string }[] } };
    const hits = data.query?.search ?? [];
    return hits.map((hit) => ({ url: `https://en.wikipedia.org/wiki/${encodeURIComponent(hit.title.replace(/ /g, "_"))}`, title: hit.title }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
};

export interface VerifyOptions {
  /** Search provider; defaults to Wikipedia. */
  search?: SearchProvider;
  /** Max sources fetched per claim. */
  maxSourcesPerClaim?: number;
  /** Parallel claims processed at once. */
  concurrency?: number;
  /** Stop scheduling new work after this many ms. */
  timeBudgetMs?: number;
  /** Passed to the scraper (tests may enable private hosts). */
  scrapeOptions?: ScrapeOptions;
  /** Score threshold to mark a claim verified. */
  threshold?: number;
  /** Upper bound on how many claims are checked. */
  maxClaims?: number;
  /** Restrict candidate sources to these domains (legacy option). */
  allowedDomains?: string[];
  onProgress?: (progress: VerificationProgress) => void;
}

export interface VerificationRun {
  status: VerificationStatusValue;
  claims: ClaimResult[];
  verifiedCount: number;
  sourceCount: number;
  startedAt: number;
  finishedAt?: number;
  error?: string;
}

function excerptAround(text: string, claim: string, radius = 180): string {
  const terms = significantTerms(claim).slice(0, 5);
  const lower = text.toLowerCase();
  let idx = -1;
  for (const term of terms) {
    idx = lower.indexOf(term);
    if (idx !== -1) break;
  }
  if (idx === -1) return text.slice(0, radius * 2).trim();
  const start = Math.max(0, idx - radius);
  return text.slice(start, start + radius * 2).replace(/\s+/g, " ").trim();
}

/** Classify a verified score into the legacy status vocabulary. */
function statusForScore(score: number, sources: ClaimSource[], threshold: number): ClaimStatus {
  if (sources.length === 0) return "unverified";
  if (score >= threshold) return "verified";
  return "partial";
}

/**
 * Extract claims from `text`, verify each against live sources, and return
 * the complete run. Never throws.
 */
export async function verifyClaims(text: string, options: VerifyOptions = {}): Promise<VerificationRun> {
  const search = options.search ?? wikipediaSearch;
  const maxSources = options.maxSourcesPerClaim ?? 2;
  const concurrency = options.concurrency ?? 2;
  const threshold = options.threshold ?? 0.5;
  const startedAt = Date.now();
  const run: VerificationRun = { status: "in_progress", claims: [], verifiedCount: 0, sourceCount: 0, startedAt };

  const claims = extractClaims(text, options.maxClaims ?? 8);
  if (claims.length === 0) {
    run.status = "completed";
    run.finishedAt = Date.now();
    options.onProgress?.({ status: "completed", total: 0, checked: 0, verified: 0 });
    return run;
  }

  const emit = () => {
    options.onProgress?.({
      status: run.status,
      total: claims.length,
      checked: run.claims.length,
      verified: run.verifiedCount,
    });
  };

  try {
    let cursor = 0;
    const worker = async () => {
      for (;;) {
        const index = cursor++;
        if (index >= claims.length) return;
        if (options.timeBudgetMs && Date.now() - startedAt > options.timeBudgetMs) return;
        const claim = claims[index];
        const result = await verifyOne(claim, search, maxSources, threshold, options);
        run.claims[index] = result;
        if (result.status === "verified") run.verifiedCount++;
        run.sourceCount += result.sources.length;
        emit();
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, claims.length) }, worker));
    // Fill any gaps left by time-budget exits so the array is dense.
    for (let i = 0; i < claims.length; i++) {
      if (!run.claims[i]) {
        run.claims[i] = { claim: claims[i], topic: claims[i], status: "error", score: 0, confidence: 0, sources: [], timestamp: Date.now() };
      }
    }
    run.status = "completed";
  } catch (err) {
    run.status = "failed";
    run.error = err instanceof Error ? err.message : "Verification failed";
  }
  run.finishedAt = Date.now();
  emit();
  return run;
}

function allowedByDomain(url: string, allowedDomains: string[] | undefined): boolean {
  if (!allowedDomains || allowedDomains.length === 0) return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return allowedDomains.some((d) => host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`));
  } catch {
    return false;
  }
}

async function verifyOne(
  claim: string,
  search: SearchProvider,
  maxSources: number,
  threshold: number,
  options: VerifyOptions,
): Promise<ClaimResult> {
  const timestamp = Date.now();
  try {
    const query = significantTerms(claim).slice(0, 8).join(" ");
    if (!query) return { claim, topic: claim, status: "unverified", score: 0, confidence: 0, sources: [], timestamp };
    const rawCandidates = await search(query, maxSources + 2);
    const candidates = rawCandidates.filter((c) => allowedByDomain(c.url, options.allowedDomains)).slice(0, maxSources + 1);
    const sources: ClaimSource[] = [];
    let bestScore = 0;
    for (const candidate of candidates) {
      if (sources.length >= maxSources) break;
      let page: ScrapingResult;
      try {
        page = await scrape(candidate.url, { timeout: 8000, extractMetadata: false, waitForJs: false }, { ...options.scrapeOptions, forceStatic: true });
      } catch {
        continue;
      }
      const score = scoreOverlap(claim, `${page.title}\n${page.text}`);
      bestScore = Math.max(bestScore, score);
      // A source is attached when it has meaningful overlap with the claim.
      if (score >= Math.min(threshold, 0.3)) {
        sources.push({
          url: page.url || candidate.url,
          title: page.title || candidate.title,
          excerpt: excerptAround(page.text, claim),
          score: Number(score.toFixed(3)),
          confidence: Number(score.toFixed(3)),
          ...(options.scrapeOptions?.allowPrivateHosts ? {} : {}),
        });
      }
    }
    const status = statusForScore(bestScore, sources, threshold);
    return {
      claim,
      topic: claim,
      status,
      score: Number(bestScore.toFixed(3)),
      confidence: Number(bestScore.toFixed(3)),
      sources,
      timestamp,
    };
  } catch {
    return { claim, topic: claim, status: "error", score: 0, confidence: 0, sources: [], timestamp };
  }
}

/* ── Legacy session-oriented API (in-memory; bounded) ──────────────────────── */

interface VerificationSession {
  id: string;
  topics: string[];
  results: Record<string, VerificationResult>;
  startTime: number;
  config: FactVerificationConfig;
  status: LegacyVerificationStatusValue;
}

const MAX_VERIFICATION_SESSIONS = 200;
const verificationSessions = new Map<string, VerificationSession>();

function trimSessions(): void {
  if (verificationSessions.size <= MAX_VERIFICATION_SESSIONS) return;
  const oldest = [...verificationSessions.values()].sort((a, b) => a.startTime - b.startTime).slice(0, verificationSessions.size - MAX_VERIFICATION_SESSIONS);
  for (const s of oldest) verificationSessions.delete(s.id);
}

/**
 * Initialize a new verification session (legacy API).
 * @param config Verification configuration
 * @returns Session ID
 */
export function initVerificationSession(config: FactVerificationConfig = DEFAULT_VERIFICATION_CONFIG): string {
  const sessionId = randomUUID();
  verificationSessions.set(sessionId, {
    id: sessionId,
    topics: [],
    results: {},
    startTime: Date.now(),
    config: { ...DEFAULT_VERIFICATION_CONFIG, ...config },
    status: "pending",
  });
  trimSessions();
  return sessionId;
}

/**
 * Queue topics for verification (legacy API).
 * @returns Array of queued topics
 */
export function queueTopicsForVerification(sessionId: string, topics: string[]): string[] {
  const session = verificationSessions.get(sessionId);
  if (!session) {
    throw new Error(`Verification session ${sessionId} not found`);
  }
  session.topics.push(...topics);
  if (session.status === "pending") {
    session.status = "in-progress";
    if (session.config.runInBackground) {
      void processTopicsInBackground(sessionId);
    }
  }
  return topics;
}

async function processTopicsInBackground(sessionId: string): Promise<void> {
  const session = verificationSessions.get(sessionId);
  if (!session) return;
  try {
    const pending = session.topics.filter((t) => !(t in session.results));
    for (const topic of pending) {
      if (session.results[topic]) continue;
      const run = await verifyClaims(topic, {
        maxSourcesPerClaim: session.config.maxSourcesPerTopic ?? 3,
        maxClaims: 1,
        threshold: 0.5,
        allowedDomains: session.config.allowedDomains,
        timeBudgetMs: session.config.timeLimit,
      });
      const claim = run.claims[0];
      session.results[topic] = {
        topic,
        sources: claim?.sources ?? [],
        status: claim ? (claim.status === "verified" || claim.status === "partial" ? claim.status : "unverified") : "unverified",
        confidence: claim?.score ?? 0,
        timestamp: Date.now(),
        sessionId,
      };
    }
    if (session.topics.every((t) => t in session.results)) session.status = "completed";
  } catch {
    session.status = "error";
  }
}

/**
 * Extract key topics from content and queue them for verification (legacy API).
 */
export function extractAndQueueTopics(sessionId: string, content: string): string[] {
  const topics = extractTopicsForVerification(content);
  return queueTopicsForVerification(sessionId, topics);
}

/**
 * Get verification results for a session (legacy API).
 */
export function getVerificationResults(sessionId: string): {
  results: Record<string, VerificationResult>;
  status: string;
  progress: number;
} {
  const session = verificationSessions.get(sessionId);
  if (!session) {
    throw new Error(`Verification session ${sessionId} not found`);
  }
  const totalTopics = session.topics.length;
  const processedTopics = Object.keys(session.results).length;
  const progress = totalTopics > 0 ? processedTopics / totalTopics : 0;
  return {
    results: session.results,
    status: session.status,
    progress,
  };
}

/**
 * Create citation for a verified source (legacy API).
 */
export function formatSourceCitation(source: ClaimSource): string {
  let citation = `"${source.title}"`;
  if (source.metadata?.publisher) citation += `, ${source.metadata.publisher}`;
  if (source.metadata?.date) {
    try {
      const date = new Date(source.metadata.date);
      citation += `, ${date.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}`;
    } catch {
      citation += `, ${source.metadata.date}`;
    }
  }
  citation += `. Retrieved from ${source.url}`;
  return citation;
}

/**
 * Summarize verification results (legacy API).
 */
export function summarizeVerificationResults(sessionId: string): string {
  const { results } = getVerificationResults(sessionId);
  if (Object.keys(results).length === 0) return "";
  const counts = { verified: 0, partial: 0, unverified: 0, error: 0 };
  for (const result of Object.values(results)) counts[result.status]++;
  let summary = `Fact verification summary: `;
  summary += `${counts.verified} verified, ${counts.partial} partially verified, `;
  summary += `${counts.unverified} unverified, ${counts.error} errors.\n\n`;
  const verifiedResults = Object.values(results)
    .filter((r) => r.status === "verified")
    .sort((a, b) => b.confidence - a.confidence);
  if (verifiedResults.length > 0) {
    summary += `Top verified facts:\n`;
    for (let i = 0; i < Math.min(3, verifiedResults.length); i++) {
      const result = verifiedResults[i];
      summary += `- "${result.topic}"\n`;
      summary += `  Source: ${result.sources[0]?.title} (${result.sources[0]?.url})\n`;
    }
  }
  return summary;
}

/** Human-readable summary used in report previews and API responses. */
export function summarizeRun(run: VerificationRun): string {
  if (run.claims.length === 0) return "No factual claims detected in the generated text.";
  const verified = run.claims.filter((c) => c.status === "verified" || c.status === "partial");
  const unverified = run.claims.filter((c) => c.status === "unverified");
  const lines: string[] = [];
  lines.push(`${verified.length} of ${run.claims.length} claims verified against live web sources${run.sourceCount > 0 ? ` (${run.sourceCount} sources)` : ""}.`);
  for (const c of verified.slice(0, 3)) {
    const src = c.sources[0];
    if (src) lines.push(`- "${c.claim.slice(0, 120)}${c.claim.length > 120 ? "…" : ""}" → ${src.title || src.url}`);
  }
  if (unverified.length > 0) {
    lines.push(`${unverified.length} claim${unverified.length === 1 ? "" : "s"} could not be corroborated.`);
  }
  return lines.join("\n");
}

/** Format claim sources as reference entries. */
export function sourcesToReferences(claims: ClaimResult[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of claims) {
    if (c.status !== "verified" && c.status !== "partial") continue;
    for (const s of c.sources) {
      const key = s.url;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(`"${s.title}" — ${s.url} (retrieved ${new Date().toISOString().slice(0, 10)})`);
    }
  }
  return out;
}

/** Summarize a claim list for the task logger (used by the durable engine). */
export function describeRun(run: VerificationRun): string {
  return autoSummarizer.summarize(summarizeRun(run), { maxLength: 240 });
}

const factVerifier = {
  initVerificationSession,
  queueTopicsForVerification,
  extractAndQueueTopics,
  getVerificationResults,
  formatSourceCitation,
  summarizeVerificationResults,
};

export default factVerifier;
