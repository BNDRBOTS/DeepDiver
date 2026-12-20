/**
 * Web scraper with two real engines:
 *
 *   1. Static HTTP engine (always available): safeFetch (SSRF-guarded,
 *      redirect-validated) + HTML parsing helpers.
 *   2. Browser engine (when Chromium is present): puppeteer-core for pages
 *      that need JavaScript, selectors waited on, or screenshots.
 *
 * The caller picks via config.waitForJs / waitForSelector / captureScreenshot;
 * if a browser is requested but unavailable we degrade to the HTTP engine and
 * record which engine ran in `renderer`.
 */
import { safeFetch, UnsafeUrlError } from "../urlGuard";
import {
  ScraperConfig,
  ScrapingResult,
  DEFAULT_SCRAPER_CONFIG,
} from "./types";
import { extractImages, extractLinks, extractMeta, extractTitle, htmlToText } from "./html";
import { isBrowserAvailable, launchBrowser } from "./browser";

export interface ScrapeOptions {
  allowPrivateHosts?: boolean;
  /** Max response body size in bytes (default 5 MB). */
  maxBytes?: number;
  /** Force the static engine even if a browser is available. */
  forceStatic?: boolean;
  chromiumPath?: string | null;
}

const MAX_HTML = 5 * 1024 * 1024;

async function readBodyCapped(response: Response, maxBytes: number): Promise<string> {
  const contentType = response.headers.get("content-type") ?? "";
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        chunks.push(value.subarray(0, value.byteLength - (total - maxBytes)));
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        break;
      }
      chunks.push(value);
    }
  }
  const buf = Buffer.concat(chunks);
  // Only decode textual payloads; binaries are ignored by the caller.
  return contentType.includes("charset=") ? buf.toString("utf8") : buf.toString("utf8");
}

function buildHttpResult(
  url: string,
  finalUrl: string,
  contentType: string,
  rawBody: string,
  config: ScraperConfig,
  startTime: number,
): ScrapingResult {
  const isHtml = contentType.includes("html") || contentType.includes("xml") || rawBody.trimStart().startsWith("<");
  const html = isHtml ? rawBody : "";
  const text = isHtml ? htmlToText(rawBody) : rawBody.replace(/\s+\n/g, "\n").trim().slice(0, 200_000);
  const { og, meta } = isHtml && config.extractMetadata !== false ? extractMeta(rawBody) : { og: {}, meta: {} };
  const title = isHtml ? extractTitle(rawBody) : "";
  const links = isHtml && config.extractMetadata !== false ? extractLinks(rawBody, finalUrl) : [];
  const images = isHtml && config.extractMetadata !== false ? extractImages(rawBody, finalUrl) : [];
  return {
    url: finalUrl,
    html,
    text,
    title,
    metadata: { og, meta, links, images },
    extractions: {},
    renderer: "http",
    timestamps: { start: startTime, end: Date.now(), duration: Date.now() - startTime },
  };
}

async function scrapeWithHttp(
  url: string,
  config: ScraperConfig,
  options: ScrapeOptions,
  startTime: number,
): Promise<ScrapingResult> {
  const timeout = config.timeout ?? DEFAULT_SCRAPER_CONFIG.timeout;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const headers: Record<string, string> = {
      ...(config.headers ?? {}),
      "user-agent": config.userAgent || "DeepDiverBot/2.0 (+https://github.com/BNDRBOTS/DeepDiver)",
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.1",
    };
    const { response, finalUrl } = await safeFetch(
      url,
      { headers, signal: controller.signal },
      { allowPrivateHosts: options.allowPrivateHosts, maxRedirects: 5 },
    );
    if (!response.ok) {
      throw new Error(`Upstream responded with HTTP ${response.status}`);
    }
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    const body = await readBodyCapped(response, options.maxBytes ?? MAX_HTML);
    return buildHttpResult(url, finalUrl, contentType, body, config, startTime);
  } finally {
    clearTimeout(timer);
  }
}

async function scrapeWithBrowser(
  url: string,
  config: ScraperConfig,
  options: ScrapeOptions,
  startTime: number,
): Promise<ScrapingResult> {
  const timeout = config.timeout ?? DEFAULT_SCRAPER_CONFIG.timeout;
  const browser = await launchBrowser(options.chromiumPath);
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 1280, height: 1024 });
    if (config.userAgent) await page.setUserAgent(config.userAgent);
    if (config.headers && Object.keys(config.headers).length > 0) {
      await page.setExtraHTTPHeaders(config.headers);
    }
    await page.goto(url, { waitUntil: "domcontentloaded", timeout });
    if (config.waitForSelector) {
      await page.waitForSelector(config.waitForSelector, { timeout });
    } else if (config.waitForJs) {
      await page.waitForNetworkIdle({ idleTime: 400, timeout: Math.min(timeout, 5000) }).catch(() => {});
    }
    const html = await page.content();
    const title = await page.title();
    const text = await page.evaluate(() => document.body?.innerText ?? "");
    const metadata =
      config.extractMetadata !== false
        ? await page.evaluate(() => {
            const og: Record<string, string> = {};
            const meta: Record<string, string> = {};
            document.querySelectorAll("meta[property^='og:']").forEach((el) => {
              const p = el.getAttribute("property");
              const c = el.getAttribute("content");
              if (p && c) og[p.slice(3)] = c;
            });
            document.querySelectorAll("meta[name]").forEach((el) => {
              const n = el.getAttribute("name");
              const c = el.getAttribute("content");
              if (n && c) meta[n] = c;
            });
            const origin = window.location.origin;
            const links = Array.from(document.querySelectorAll("a[href]"))
              .slice(0, 100)
              .map((a) => {
                try {
                  const full = new URL((a as HTMLAnchorElement).href).toString();
                  return { url: full, text: (a.textContent ?? "").trim().slice(0, 200), isInternal: full.startsWith(origin) };
                } catch {
                  return null;
                }
              })
              .filter((x): x is { url: string; text: string; isInternal: boolean } => x !== null);
            const images = Array.from(document.querySelectorAll("img[src]"))
              .slice(0, 100)
              .map((node) => {
                const img = node as HTMLImageElement;
                return {
                  url: img.src,
                  alt: img.alt ?? "",
                  ...(img.width ? { width: img.width } : {}),
                  ...(img.height ? { height: img.height } : {}),
                };
              });
            return { og, meta, links, images };
          })
        : { og: {}, meta: {}, links: [], images: [] };

    const extractions: Record<string, string | boolean | null> = {};
    for (const el of config.extractElements ?? []) {
      try {
        if (el.type === "exists") {
          extractions[el.name] = (await page.$(el.selector)) !== null;
        } else if (el.type === "text") {
          extractions[el.name] = await page.$eval(el.selector, (node) => (node.textContent ?? "").trim());
        } else if (el.type === "html") {
          extractions[el.name] = await page.$eval(el.selector, (node) => node.innerHTML);
        } else if (el.type === "attribute" && el.attribute) {
          const attrName = el.attribute;
          extractions[el.name] = await page.$eval(el.selector, (node, a) => node.getAttribute(a) ?? "", attrName);
        }
      } catch {
        extractions[el.name] = null;
      }
    }

    let screenshot: string | undefined;
    if (config.captureScreenshot) {
      const buf = await page.screenshot({ type: "png" });
      screenshot = Buffer.from(buf as Uint8Array).toString("base64");
    }

    return {
      url: page.url(),
      html,
      text: text.slice(0, 200_000),
      title,
      metadata,
      extractions,
      ...(screenshot ? { screenshot } : {}),
      renderer: "browser",
      timestamps: { start: startTime, end: Date.now(), duration: Date.now() - startTime },
    };
  } finally {
    await page.close().catch(() => {});
  }
}

/**
 * Scrape a URL.
 * @throws UnsafeUrlError when the URL targets a blocked network range.
 */
export async function scrape(url: string, config: ScraperConfig = {}, options: ScrapeOptions = {}): Promise<ScrapingResult> {
  const startTime = Date.now();
  const merged: ScraperConfig = { ...DEFAULT_SCRAPER_CONFIG, ...config };
  const wantsBrowser =
    !options.forceStatic &&
    (Boolean(config.waitForSelector) || Boolean(config.extractElements?.length) || config.captureScreenshot === true || (config.waitForJs === true && isBrowserAvailable(options.chromiumPath)));

  if (wantsBrowser && isBrowserAvailable(options.chromiumPath)) {
    try {
      return await scrapeWithBrowser(url, merged, options, startTime);
    } catch (err) {
      if (err instanceof UnsafeUrlError) throw err;
      // Browser navigation failed (timeout, crash) — fall back to static HTTP.
      // If the static engine also fails, its error is the more actionable one.
    }
  }
  return scrapeWithHttp(url, merged, options, startTime);
}

export { closeSharedBrowser } from "./browser";
export default { scrape };
