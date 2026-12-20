/**
 * Typed API client. All calls are same-origin (relative URLs) and include
 * credentials so the signed session cookie travels. State-changing requests
 * echo the `dd_csrf` cookie in `X-CSRF-Token` (double-submit).
 */
import type {
  ApiErrorBody,
  GenerationStatus,
  ReportRequest,
  ResearchReport,
  VerificationStatus,
} from "@shared/research";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string = "error",
    public readonly details?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const prefix = `${name}=`;
  for (const part of document.cookie.split("; ")) {
    if (part.startsWith(prefix)) return decodeURIComponent(part.slice(prefix.length));
  }
  return null;
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const method = options.method ?? "GET";
  const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") {
    const csrf = readCookie("dd_csrf");
    if (csrf) headers["X-CSRF-Token"] = csrf;
  }

  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      credentials: "include",
      cache: "no-store",
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError(0, "Network error — check your connection and try again.", "network_error");
  }

  let data: unknown = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const body = (data ?? {}) as Partial<ApiErrorBody>;
    throw new ApiError(res.status, body.error || `Request failed (${res.status})`, body.code || "error", body.details);
  }
  return data as T;
}

/* ── payload types ─────────────────────────────────────────────────────── */

export interface ConfigResponse {
  aiMode: "live" | "sample";
  model: string;
  paymentsEnabled: boolean;
  price: { amount: number; currency: string; formatted: string };
  limits: { minWords: number; maxWords: number; maxTopicChars: number; maxAdditionalChars: number };
}

export interface PurchaseStatusResponse {
  purchased: boolean;
  email: string | null;
  paymentsEnabled: boolean;
  freeAccess: boolean;
}

export interface ReportSummary {
  id: number;
  sessionId: string;
  title: string;
  topic: string;
  wordCount: number;
  createdAt: string;
  verificationEnabled: boolean | null;
}

export interface GenerateResponse {
  sessionId: string;
  status: GenerationStatus;
}

export interface ReportResponse {
  content: ResearchReport;
  status: GenerationStatus;
}

export const api = {
  config: () => request<ConfigResponse>("/api/config"),
  purchaseStatus: () => request<PurchaseStatusResponse>("/api/purchase-status"),
  logout: () => request<{ success: boolean }>("/api/logout", { method: "POST", body: {} }),
  createCheckout: (email: string) => request<{ url: string; sessionId: string }>("/api/checkout", { method: "POST", body: { email } }),
  verifyCheckout: (sessionId: string) =>
    request<{ status: string; purchased: boolean; freeAccess?: boolean }>(`/api/checkout/verify?session_id=${encodeURIComponent(sessionId)}`),
  generate: (payload: ReportRequest, idempotencyKey: string) =>
    request<GenerateResponse>("/api/generate", {
      method: "POST",
      body: payload,
      headers: { "Idempotency-Key": idempotencyKey },
    }),
  researchStatus: (sessionId: string, signal?: AbortSignal) =>
    request<{ status: GenerationStatus }>(`/api/research-status/${encodeURIComponent(sessionId)}`, { signal }),
  researchReport: (sessionId: string, signal?: AbortSignal) =>
    request<ReportResponse>(`/api/research-report/${encodeURIComponent(sessionId)}`, { signal }),
  verificationStatus: (sessionId: string, signal?: AbortSignal) =>
    request<{ verification: VerificationStatus }>(`/api/verification-status/${encodeURIComponent(sessionId)}`, { signal }),
  reports: () => request<{ reports: ReportSummary[] }>("/api/reports"),
  report: (id: number) => request<{ report: { id: number; content: ResearchReport; title: string; topic: string; createdAt: string } }>(`/api/reports/${id}`),
};

/** Generate a client-side idempotency key (one per form submission attempt). */
export function makeIdempotencyKey(): string {
  const c = typeof globalThis !== "undefined" ? (globalThis.crypto as Crypto | undefined) : undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
