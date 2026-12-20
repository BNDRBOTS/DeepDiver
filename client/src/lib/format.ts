/** Locale-aware formatting helpers (user's locale, not hard-coded en-US). */

const NUMBER_LOCALE = typeof navigator !== "undefined" ? navigator.language : "en-US";

export function formatNumber(value: number): string {
  return new Intl.NumberFormat(NUMBER_LOCALE).format(value);
}

export function formatCompact(value: number): string {
  return new Intl.NumberFormat(NUMBER_LOCALE, { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

export function formatDate(iso: string | undefined | null): string {
  if (!iso) return new Date().toLocaleDateString(NUMBER_LOCALE, { year: "numeric", month: "long", day: "numeric" });
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(NUMBER_LOCALE, { year: "numeric", month: "long", day: "numeric" });
}

export function formatDateTime(iso: string | undefined | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(NUMBER_LOCALE, { year: "numeric", month: "short", day: "numeric" });
}

export function formatEta(seconds: number | undefined | null): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds) || seconds <= 0) return "";
  if (seconds < 60) return `~${Math.max(1, Math.round(seconds))}s left`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `~${minutes} min left`;
  return `~${(seconds / 3600).toFixed(1)} h left`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}
