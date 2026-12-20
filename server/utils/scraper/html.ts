/**
 * Small, dependency-free HTML helpers used when scraping without a browser.
 * They are deliberately conservative: strip executable content, cap output,
 * and never throw on malformed markup.
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  copy: "©",
  reg: "®",
  trade: "™",
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const isHex = entity[1]?.toLowerCase() === "x";
      const code = Number.parseInt(isHex ? entity.slice(2) : entity.slice(1), isHex ? 16 : 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function extractTitle(html: string): string {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return "";
  return decodeEntities(match[1]).replace(/\s+/g, " ").trim().slice(0, 300);
}

export function extractMeta(html: string): { og: Record<string, string>; meta: Record<string, string> } {
  const og: Record<string, string> = {};
  const meta: Record<string, string> = {};
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metaTags) {
    const property = attr(tag, "property");
    const name = attr(tag, "name");
    const content = attr(tag, "content");
    if (!content) continue;
    if (property?.startsWith("og:")) og[property.slice(3)] = content;
    else if (name) meta[name] = content;
  }
  return { og, meta };
}

function attr(tag: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
  const m = tag.match(re);
  if (!m) return undefined;
  return decodeEntities(m[2] ?? m[3] ?? m[4] ?? "");
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|svg|template|iframe|object)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<\/(p|div|section|article|header|footer|li|tr|h[1-6]|blockquote|pre)>/gi, "\n")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .split("\n")
    .map((line) => line.replace(/[ \t\r\f\v]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n")
    .slice(0, 200_000);
}

export function extractLinks(html: string, baseUrl: string, limit = 100): { url: string; text: string; isInternal: boolean }[] {
  const out: { url: string; text: string; isInternal: boolean }[] = [];
  const seen = new Set<string>();
  let origin = "";
  try {
    origin = new URL(baseUrl).origin;
  } catch {
    /* ignore */
  }
  const anchorRe = /<a\b[^>]*href\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(html)) !== null && out.length < limit) {
    const href = decodeEntities(m[2] ?? m[3] ?? m[4] ?? "").trim();
    if (!href || href.startsWith("#") || /^javascript:/i.test(href) || /^data:/i.test(href) || /^mailto:/i.test(href)) continue;
    let full: string;
    try {
      full = new URL(href, baseUrl).toString();
    } catch {
      continue;
    }
    if (!/^https?:/i.test(full) || seen.has(full)) continue;
    seen.add(full);
    const text = decodeEntities((m[5] ?? "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim().slice(0, 200);
    out.push({ url: full, text, isInternal: origin !== "" && full.startsWith(origin) });
  }
  return out;
}

export function extractImages(html: string, baseUrl: string, limit = 100): { url: string; alt: string; width?: number; height?: number }[] {
  const out: { url: string; alt: string; width?: number; height?: number }[] = [];
  const seen = new Set<string>();
  const imgRe = /<img\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = imgRe.exec(html)) !== null && out.length < limit) {
    const src = attr(m[0], "src");
    if (!src || /^data:/i.test(src)) continue;
    let full: string;
    try {
      full = new URL(src, baseUrl).toString();
    } catch {
      continue;
    }
    if (!/^https?:/i.test(full) || seen.has(full)) continue;
    seen.add(full);
    const w = Number.parseInt(attr(m[0], "width") ?? "", 10);
    const h = Number.parseInt(attr(m[0], "height") ?? "", 10);
    out.push({
      url: full,
      alt: attr(m[0], "alt") ?? "",
      ...(Number.isFinite(w) ? { width: w } : {}),
      ...(Number.isFinite(h) ? { height: h } : {}),
    });
  }
  return out;
}
