/**
 * Real data transformations over scraped results.
 *
 * Targets: "html" | "text" | "title" | "metadata" | "extractions" | dot paths
 * Operations and their options:
 *   filter  { pattern?: string, flags?: string, negate?: boolean, selector?: string }
 *             strings → lines kept if they contain `pattern` (or regex);
 *             arrays  → items whose JSON/text matches.
 *   extract { pattern: string, flags?: string, group?: number }
 *             strings → all regex matches (text if group 0, captured group otherwise);
 *             arrays  → item values at `field` (or whole items) matching pattern.
 *   replace { search: string, replacement?: string, flags?: string, all?: boolean }
 *   split   { delimiter?: string (default /\s+/\n), limit?: number }
 *   join    { delimiter?: string (default ", "), field?: string }
 *   map     { field?: string, prefix?: string, suffix?: string, trim?: boolean }
 */
import type { ScrapingResult, TransformationOperation, TransformationResult } from "./types";

function getTargetData(result: ScrapingResult, target: string): unknown {
  if (target === "html") return result.html;
  if (target === "text") return result.text;
  if (target === "title") return result.title;
  if (target === "url") return result.url;
  if (target === "metadata") return result.metadata;
  if (target === "extractions") return result.extractions;
  let current: unknown = result;
  for (const part of target.split(".")) {
    if (current === null || current === undefined || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function buildRegex(pattern: string, flags = ""): RegExp {
  // Cap pattern length and guard against pathological flags (no stateful g issues in matchAll).
  return new RegExp(pattern.slice(0, 500), flags.replace(/[^gimsuy]/g, "").slice(0, 6));
}

function applyOperation(data: unknown, op: TransformationOperation): unknown {
  const opts = op.options ?? {};
  switch (op.type) {
    case "filter": {
      const pattern = typeof opts.pattern === "string" ? opts.pattern : "";
      const flags = typeof opts.flags === "string" ? opts.flags : "";
      const negate = opts.negate === true;
      const re = pattern ? buildRegex(pattern, flags) : null;
      const test = (s: string) => {
        const hit = re ? re.test(s) : Boolean(opts.selector && false);
        return negate ? !hit : hit;
      };
      if (Array.isArray(data)) return data.filter((item) => test(asText(item)));
      return asText(data).split("\n").filter((line) => line.trim() !== "" && test(line));
    }
    case "extract": {
      const pattern = typeof opts.pattern === "string" ? opts.pattern : "";
      const flags = typeof opts.flags === "string" ? opts.flags : "g";
      const group = typeof opts.group === "number" ? opts.group : 0;
      const field = typeof opts.field === "string" ? opts.field : undefined;
      const re = pattern ? buildRegex(pattern, flags.includes("g") ? flags : flags + "g") : null;
      if (!re) return Array.isArray(data) ? data : [];
      if (Array.isArray(data)) {
        return data
          .map((item) => (field && item && typeof item === "object" ? (item as Record<string, unknown>)[field] : item))
          .map((v) => asText(v))
          .filter((s) => {
            re.lastIndex = 0;
            return re.test(s);
          });
      }
      const text = asText(data);
      const out: string[] = [];
      for (const m of text.matchAll(re)) {
        const captured = m[group];
        if (captured !== undefined) out.push(captured.trim());
      }
      return out;
    }
    case "replace": {
      const search = typeof opts.search === "string" ? opts.search : "";
      const replacement = typeof opts.replacement === "string" ? opts.replacement : "";
      const flags = (typeof opts.flags === "string" ? opts.flags : "") + (opts.all === true ? "g" : "");
      if (!search) return data;
      const re = buildRegex(search, flags);
      if (typeof data === "string") return data.replace(re, replacement);
      if (Array.isArray(data)) return data.map((v) => asText(v).replace(re, replacement));
      return asText(data).replace(re, replacement);
    }
    case "split": {
      const rawDelim = typeof opts.delimiter === "string" ? opts.delimiter : "\n";
      const limit = typeof opts.limit === "number" ? Math.max(1, Math.min(1000, opts.limit)) : 1000;
      return asText(data)
        .split(rawDelim)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, limit);
    }
    case "join": {
      const delimiter = typeof opts.delimiter === "string" ? opts.delimiter : ", ";
      if (!Array.isArray(data)) return asText(data);
      const field = typeof opts.field === "string" ? opts.field : undefined;
      return data
        .map((item) => (field && item && typeof item === "object" ? asText((item as Record<string, unknown>)[field]) : asText(item)))
        .join(delimiter);
    }
    case "map": {
      const prefix = typeof opts.prefix === "string" ? opts.prefix : "";
      const suffix = typeof opts.suffix === "string" ? opts.suffix : "";
      const trim = opts.trim === true;
      const field = typeof opts.field === "string" ? opts.field : undefined;
      const list = Array.isArray(data) ? data : asText(data).split("\n").filter(Boolean);
      return list.map((item) => {
        let s = field && item && typeof item === "object" ? asText((item as Record<string, unknown>)[field]) : asText(item);
        if (trim) s = s.trim();
        return `${prefix}${s}${suffix}`;
      });
    }
    default:
      throw new Error(`Unknown transformation type: ${String(op.type)}`);
  }
}

export async function transform(scraped: ScrapingResult, operation: TransformationOperation): Promise<TransformationResult> {
  const start = Date.now();
  try {
    if (operation.type !== "join" && operation.type !== "extract" && operation.options?.pattern && typeof operation.options.pattern === "string" && operation.options.pattern.length > 500) {
      throw new Error("Pattern too long");
    }
    const targetData = getTargetData(scraped, operation.target);
    if (targetData === undefined) {
      throw new Error(`Unknown target: ${operation.target}`);
    }
    const transformedData = applyOperation(targetData, operation);
    return {
      outputField: operation.outputField,
      transformationType: operation.type,
      sourceUrl: scraped.url,
      transformedData,
      timestamps: { start, end: Date.now(), duration: Date.now() - start },
    };
  } catch (error) {
    return {
      outputField: operation.outputField,
      transformationType: operation.type,
      sourceUrl: scraped.url,
      transformedData: null,
      timestamps: { start, end: Date.now(), duration: Date.now() - start },
      error: { message: error instanceof Error ? error.message : "Transformation failed" },
    };
  }
}

export default { transform };
