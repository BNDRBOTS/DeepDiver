/**
 * Deterministic, dependency-free summarizer for scraper output and report
 * previews. Never throws: any unexpected input degrades to a plain string.
 *
 * Legacy module name (`server/utils/autoSummarizer`) and public surface are
 * preserved: `SummarizerOptions`, `AutoSummarizer` with `summarize(data, opts)`,
 * and the `autoSummarizer` singleton.
 */
export interface SummarizerOptions {
  maxLength?: number;
  format?: "text" | "json";
  includeMetadata?: boolean;
}

export class AutoSummarizer {
  summarize(data: unknown, options: SummarizerOptions = {}): string {
    const maxLength = Math.max(20, options.maxLength ?? 200);
    try {
      if (data === null || data === undefined) return "[No data available]";
      if (typeof data === "string") return this.text(data, maxLength);
      if (Array.isArray(data)) return this.array(data, maxLength);
      if (typeof data === "object") {
        const obj = data as Record<string, unknown>;
        if (options.format === "json") return this.json(obj, maxLength);
        // A scraping result has a recognisable shape: prefer title + digest.
        if (typeof obj.title === "string" && typeof obj.text === "string") {
          const url = typeof obj.url === "string" && obj.url ? ` (${obj.url})` : "";
          const head = this.text(obj.title.trim() || "Untitled page", 80);
          const body = this.text(obj.text, Math.max(40, maxLength - head.length - url.length - 4));
          return this.clamp(`${head}${url}: ${body}`, maxLength);
        }
        const title = obj.title ?? obj.name;
        if (typeof title === "string") return this.text(title, maxLength);
        const keys = Object.keys(obj);
        if (keys.length === 0) return "{}";
        const base = `{ ${keys.slice(0, 5).join(", ")}${keys.length > 5 ? `, +${keys.length - 5} more` : ""} }`;
        if (!options.includeMetadata) return this.clamp(base, maxLength);
        return this.clamp(`${base} — keys: ${keys.slice(0, 12).join(", ")}`, maxLength);
      }
      return this.clamp(String(data), maxLength);
    } catch {
      return "[Unavailable]";
    }
  }

  private text(value: string, maxLength: number): string {
    const clean = value.replace(/\s+/g, " ").trim();
    return this.clamp(clean, maxLength);
  }

  private array(items: unknown[], maxLength: number): string {
    if (items.length === 0) return "[]";
    const preview = items
      .slice(0, 3)
      .map((item) => (typeof item === "object" && item !== null ? this.summarize(item, { maxLength: 40 }) : String(item)))
      .join("; ");
    const suffix = items.length > 3 ? ` …and ${items.length - 3} more` : "";
    return this.clamp(`[${items.length} items] ${preview}${suffix}`, maxLength);
  }

  /**
   * JSON summary that is ALWAYS valid JSON. Over-long output is shortened by
   * clamping field values, and as a last resort wrapped in { summary: "…" } —
   * never sliced mid-token.
   */
  private json(obj: Record<string, unknown>, maxLength: number): string {
    const budget = Math.max(120, maxLength * 4);
    const simplified = this.simplify(obj, maxLength);
    let out = JSON.stringify(simplified, null, 2);
    if (out.length <= budget) return out;
    for (const [key, value] of Object.entries(simplified)) {
      if (typeof value === "string" && value.length > 40) simplified[key] = this.clamp(value, 40);
    }
    out = JSON.stringify(simplified, null, 2);
    if (out.length <= budget) return out;
    return JSON.stringify({ summary: this.clamp(out.replace(/\s+/g, " "), Math.max(40, budget - 20)) });
  }

  private simplify(obj: Record<string, unknown>, depth: number): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === "string") out[key] = this.clamp(value.replace(/\s+/g, " ").trim(), Math.max(60, depth));
      else if (typeof value === "number" || typeof value === "boolean" || value === null) out[key] = value;
      else if (Array.isArray(value)) out[key] = `[${value.length} items]`;
      else if (typeof value === "object") out[key] = "{…}";
    }
    return out;
  }

  private clamp(text: string, maxLength: number): string {
    if (text.length <= maxLength) return text;
    return `${text.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
  }
}

export const autoSummarizer = new AutoSummarizer();

export default AutoSummarizer;
