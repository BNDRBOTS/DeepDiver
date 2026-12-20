/**
 * Shared research contracts used by both the server engine and the browser UI.
 * Keeping these in one module guarantees the API and the client never drift.
 */

export type VerificationLevel = "low" | "medium" | "high";

export interface ReportSubsection {
  title: string;
  content: string;
  citations?: string[];
}

export interface ReportSection {
  title: string;
  content: string;
  subsections?: ReportSubsection[];
  citations?: string[];
}

export interface ReportVerificationMeta {
  enabled: boolean;
  status: string;
  sourcesVerified: number;
  level: string;
}

export interface ResearchReport {
  title: string;
  executive_summary: string;
  toc: string[];
  introduction: string;
  sections: ReportSection[];
  conclusion: string;
  references: string[];
  generated_date: string;
  verification?: ReportVerificationMeta;
  /** True when the report was produced without a live model (no OPENAI_API_KEY). */
  sample?: boolean;
  word_count?: number;
  reading_minutes?: number;
}

export type ResearchStage =
  | "initializing"
  | "outline"
  | "introduction"
  | "sections"
  | "conclusion"
  | "references"
  | "completed"
  | "failed"
  | "cancelled";

export type ResearchStatus = "pending" | "in_progress" | "completed" | "failed" | "cancelled";

/** Terminal states can never transition again (enforced in the database). */
export const TERMINAL_RESEARCH_STATUSES: readonly ResearchStatus[] = [
  "completed",
  "failed",
  "cancelled",
];

export interface GenerationStatus {
  sessionId?: string;
  stage: ResearchStage;
  progress: number;
  currentTask?: string;
  estimatedTimeRemaining?: number;
  createdContent?: number;
  targetWordCount: number;
  status: ResearchStatus;
  error?: string;
  updatedAt?: string;
}

export interface VerificationStatus {
  enabled: boolean;
  status: string;
  progress: number;
  summary?: string;
  verifiedCount?: number;
  sourceCount?: number;
}

export interface ApiErrorBody {
  error: string;
  code?: string;
  details?: string;
  requestId?: string;
}

export interface ReportRequest {
  topic: string;
  wordCount: number;
  additionalRequirements?: string;
  includeReferences: boolean;
  enableFactVerification?: boolean;
  verificationLevel?: VerificationLevel;
  allowedDomains?: string[];
}

/** Word count helper shared by server (metadata) and client (display). */
export function countWords(text: string | undefined | null): number {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function countReportWords(report: Pick<ResearchReport, "executive_summary" | "introduction" | "sections" | "conclusion">): number {
  let total = countWords(report.executive_summary) + countWords(report.introduction) + countWords(report.conclusion);
  for (const section of report.sections) {
    total += countWords(section.content);
    for (const sub of section.subsections ?? []) {
      total += countWords(sub.content);
    }
  }
  return total;
}
