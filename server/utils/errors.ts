/** Error taxonomy shared by routes. HttpError carries a status and stable code. */
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string = "error",
    public readonly details?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

/**
 * Raised when report generation cannot proceed for a configuration or model
 * reason. Carries status 503 so routes return a service-unavailable envelope
 * with a safe message instead of a 200 or a stack trace.
 */
export class ReportGenerationError extends HttpError {
  constructor(message: string, code = "report_generation_unavailable") {
    super(503, message, code);
    this.name = "ReportGenerationError";
  }
}

export function badRequest(message: string, details?: string): HttpError {
  return new HttpError(400, message, "bad_request", details);
}

export function paymentRequired(message = "Payment required to access this endpoint"): HttpError {
  return new HttpError(402, message, "payment_required");
}

export function notFound(message = "Not found"): HttpError {
  return new HttpError(404, message, "not_found");
}

export function conflict(message: string, code = "conflict"): HttpError {
  return new HttpError(409, message, code);
}

export function tooManyRequests(message = "Too many requests"): HttpError {
  return new HttpError(429, message, "rate_limited");
}

export function serviceUnavailable(message: string, code = "service_unavailable"): HttpError {
  return new HttpError(503, message, code);
}

/** Turn a ZodError into a compact, user-safe validation message. */
export function formatZodError(err: ZodError): string {
  return err.issues
    .map((issue) => {
      const path = issue.path.join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    })
    .join("; ");
}

/** Duck-typed error with an HTTP status (avoids circular imports with scraper). */
interface StatusCarryingError extends Error {
  status: number;
  code?: string;
}

function hasStatus(err: unknown): err is StatusCarryingError {
  return (
    err instanceof Error &&
    typeof (err as unknown as { status?: unknown }).status === "number" &&
    Number.isInteger((err as unknown as { status: number }).status) &&
    (err as unknown as { status: number }).status >= 400 &&
    (err as unknown as { status: number }).status <= 599
  );
}

export function toHttpError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  if (err instanceof ZodError) return new HttpError(400, formatZodError(err), "validation_failed");
  if (hasStatus(err)) {
    return new HttpError(err.status, err.message, err.code ?? "error");
  }
  const message = err instanceof Error ? err.message : "Internal server error";
  return new HttpError(500, message, "internal_error");
}
