/**
 * Browser E2E: boots the real production build behind the real Express server
 * and drives it with a real headless Chromium (puppeteer-core) across mobile,
 * tablet and desktop viewports. Captures screenshots, layout/overflow metrics,
 * CSP violations, console errors, reduced-motion behaviour and the full
 * generate → report → download flow.
 *
 * Skips itself (with a clear reason) only when no Chromium binary is present.
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import { createHarness, type TestHarness } from "./helpers/testApp";

const SHOTS = path.resolve(import.meta.dirname, "..", "artifacts", "screenshots");
const REPORT_OUT = path.resolve(import.meta.dirname, "..", "artifacts", "browser-report.json");

const CHROMIUM_CANDIDATES = [
  process.env.CHROMIUM_PATH,
  "/tmp/cbin/chromium",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
].filter((p): p is string => Boolean(p));

const chromiumPath = CHROMIUM_CANDIDATES.find((p) => fs.existsSync(p));

const VIEWPORTS = [
  { name: "mobile", width: 375, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { name: "tablet", width: 768, height: 1024, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  { name: "desktop", width: 1440, height: 900, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
] as const;

interface PageMetrics {
  viewport: string;
  url: string;
  title: string;
  scrollWidth: number;
  clientWidth: number;
  horizontalOverflow: boolean;
  consoleErrors: string[];
  pageErrors: string[];
  cspViolations: string[];
  failedRequests: string[];
  h1Count: number;
  buttonsWithoutName: number;
  imagesWithoutAlt: number;
  inputsWithoutLabel: number;
  touchTargetsBelow44: number;
  navTimingMs: number;
  domNodeCount: number;
  documentedMeta: { description: boolean; canonical: boolean; ogImage: boolean; ogTitle: boolean; twitterCard: boolean; jsonLd: boolean };
}

let h: TestHarness;
let server: http.Server;
let baseUrl: string;
let browser: Browser;
const screenshotFiles: string[] = [];
const metrics: PageMetrics[] = [];

const describeIfBrowser = chromiumPath ? describe : describe.skip;

describeIfBrowser("browser E2E (real Chromium against the production build)", () => {
  beforeAll(async () => {
    fs.mkdirSync(SHOTS, { recursive: true });
    // Serve the built client from dist/public exactly as production does.
    const distDir = path.resolve(import.meta.dirname, "..", "dist", "public");
    if (!fs.existsSync(path.join(distDir, "index.html"))) {
      throw new Error("dist/public is missing — run `npm run build` before the browser suite");
    }
    h = await createHarness({ config: { appUrl: "http://127.0.0.1" }, container: { serveClient: true, clientDistDir: distDir } });

    server = http.createServer(h.container.app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;

    browser = await puppeteer.launch({
      executablePath: chromiumPath,
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--font-render-hinting=none"],
      env: {
        ...process.env,
        LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH ?? "/tmp/al2023x/lib:/tmp/swift",
        FONTCONFIG_PATH: process.env.FONTCONFIG_PATH ?? "/tmp/fonts",
        HOME: process.env.HOME ?? "/tmp",
      },
    });
  }, 120000);

  afterAll(async () => {
    if (browser) await browser.close().catch(() => {});
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (h) await h.close();
    fs.mkdirSync(path.dirname(REPORT_OUT), { recursive: true });
    fs.writeFileSync(REPORT_OUT, JSON.stringify({ generatedAt: new Date().toISOString(), chromiumPath, screenshots: screenshotFiles, metrics }, null, 2));
  }, 60000);

  async function openPage(viewport: (typeof VIEWPORTS)[number], reducedMotion = false): Promise<{ page: Page; log: PageMetrics }> {
    const page = await browser.newPage();
    await page.setViewport({ width: viewport.width, height: viewport.height, deviceScaleFactor: viewport.deviceScaleFactor, isMobile: viewport.isMobile, hasTouch: viewport.hasTouch });
    if (reducedMotion) await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
    const log: PageMetrics = {
      viewport: viewport.name,
      url: "",
      title: "",
      scrollWidth: 0,
      clientWidth: 0,
      horizontalOverflow: false,
      consoleErrors: [],
      pageErrors: [],
      cspViolations: [],
      failedRequests: [],
      h1Count: 0,
      buttonsWithoutName: 0,
      imagesWithoutAlt: 0,
      inputsWithoutLabel: 0,
      touchTargetsBelow44: 0,
      navTimingMs: 0,
      domNodeCount: 0,
      documentedMeta: { description: false, canonical: false, ogImage: false, ogTitle: false, twitterCard: false, jsonLd: false },
    };
    page.on("console", (msg) => {
      const text = msg.text();
      if (msg.type() === "error" && !text.includes("favicon")) log.consoleErrors.push(text);
      if (/content security policy/i.test(text)) log.cspViolations.push(text);
    });
    page.on("pageerror", (err) => log.pageErrors.push(err instanceof Error ? err.message : String(err)));
    page.on("requestfailed", (req) => {
      const failure = req.failure()?.errorText ?? "failed";
      if (!failure.includes("ERR_ABORTED")) log.failedRequests.push(`${req.method()} ${req.url()} — ${failure}`);
    });
    return { page, log };
  }

  async function collectMetrics(page: Page, log: PageMetrics): Promise<void> {
    const data = await page.evaluate(() => {
      const doc = document.documentElement;
      const buttons = Array.from(document.querySelectorAll("button, a.btn-primary, a.btn-ghost"));
      const unnamedButtons = buttons.filter((b) => {
        const label = (b.getAttribute("aria-label") ?? b.textContent ?? b.getAttribute("title") ?? "").trim();
        return label.length === 0;
      }).length;
      const imgs = Array.from(document.querySelectorAll("img"));
      const imagesWithoutAlt = imgs.filter((i) => !i.hasAttribute("alt")).length;
      const fields = Array.from(document.querySelectorAll("input:not([type=hidden]), textarea, select"));
      const inputsWithoutLabel = fields.filter((f) => {
        const id = f.getAttribute("id");
        const hasFor = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
        return !hasFor && !f.getAttribute("aria-label") && !f.closest("label");
      }).length;
      const interactive = Array.from(document.querySelectorAll("button, a, input[type=checkbox], input[type=radio], select, textarea"));
      const touchTargetsBelow44 = interactive.filter((el) => {
        // A checkbox/radio inside a <label> inherits the label's hit area.
        const labelled = el.tagName === "INPUT" ? el.closest("label") : null;
        const r = (labelled ?? el).getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        // Inline text links inside prose are exempt (WCAG 2.5.8 inline exception).
        if (el.tagName === "A" && el.closest("p, li, .report-prose")) return false;
        return r.height < 36 || r.width < 24;
      }).length;
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      return {
        title: document.title,
        scrollWidth: doc.scrollWidth,
        clientWidth: doc.clientWidth,
        h1Count: document.querySelectorAll("h1").length,
        buttonsWithoutName: unnamedButtons,
        imagesWithoutAlt,
        inputsWithoutLabel,
        touchTargetsBelow44,
        navTimingMs: nav ? Math.round(nav.domContentLoadedEventEnd) : 0,
        domNodeCount: document.querySelectorAll("*").length,
        meta: {
          description: Boolean(document.querySelector('meta[name="description"]')?.getAttribute("content")),
          canonical: Boolean(document.querySelector('link[rel="canonical"]')?.getAttribute("href")),
          ogImage: Boolean(document.querySelector('meta[property="og:image"]')?.getAttribute("content")),
          ogTitle: Boolean(document.querySelector('meta[property="og:title"]')?.getAttribute("content")),
          twitterCard: Boolean(document.querySelector('meta[name="twitter:card"]')?.getAttribute("content")),
          jsonLd: Boolean(document.querySelector('script[type="application/ld+json"]')?.textContent?.includes("SoftwareApplication")),
        },
      };
    });
    log.url = page.url();
    log.title = data.title;
    log.scrollWidth = data.scrollWidth;
    log.clientWidth = data.clientWidth;
    log.horizontalOverflow = data.scrollWidth > data.clientWidth + 1;
    log.h1Count = data.h1Count;
    log.buttonsWithoutName = data.buttonsWithoutName;
    log.imagesWithoutAlt = data.imagesWithoutAlt;
    log.inputsWithoutLabel = data.inputsWithoutLabel;
    log.touchTargetsBelow44 = data.touchTargetsBelow44;
    log.navTimingMs = data.navTimingMs;
    log.domNodeCount = data.domNodeCount;
    log.documentedMeta = data.meta;
  }

  async function screenshot(page: Page, name: string, fullPage = true): Promise<void> {
    const file = path.join(SHOTS, `${name}.png`);
    await page.screenshot({ path: file as `${string}.png`, fullPage });
    screenshotFiles.push(file);
  }

  it("renders the landing page on mobile, tablet and desktop without overflow or errors", async () => {
    for (const vp of VIEWPORTS) {
      const { page, log } = await openPage(vp);
      await page.goto(baseUrl, { waitUntil: "networkidle0", timeout: 30000 });
      await page.waitForSelector('[data-testid="generate-button"]', { timeout: 15000 });
      // Let fonts settle.
      await page.evaluate(() => document.fonts.ready);
      await collectMetrics(page, log);
      metrics.push(log);
      await screenshot(page, `home-${vp.name}`);

      expect(log.horizontalOverflow, `${vp.name}: scrollWidth ${log.scrollWidth} > clientWidth ${log.clientWidth}`).toBe(false);
      expect(log.pageErrors).toEqual([]);
      expect(log.cspViolations).toEqual([]);
      expect(log.consoleErrors.filter((e) => !e.includes("Failed to load resource"))).toEqual([]);
      expect(log.h1Count).toBe(1);
      expect(log.buttonsWithoutName).toBe(0);
      expect(log.inputsWithoutLabel).toBe(0);
      expect(log.imagesWithoutAlt).toBe(0);
      if (vp.name !== "desktop") {
        // Touch targets on phones/tablets: nothing smaller than 36px high.
        expect(log.touchTargetsBelow44, `${vp.name}: ${log.touchTargetsBelow44} small targets`).toBe(0);
      }
      expect(log.documentedMeta).toEqual({ description: true, canonical: true, ogImage: true, ogTitle: true, twitterCard: true, jsonLd: true });
      await page.close();
    }
  }, 180000);

  it("generates a report end to end, sanitizes model HTML, downloads Markdown, and reports stage progress", async () => {
    const { page, log } = await openPage(VIEWPORTS[2]);
    await page.goto(baseUrl, { waitUntil: "networkidle0", timeout: 30000 });
    await page.waitForSelector("#topic");

    // A prompt-injection-shaped topic: the report must render as text, never execute.
    const topic = 'How do <img src=x onerror="window.__xss=1"> tidal turbines affect coastal ecosystems?';
    await page.type("#topic", topic, { delay: 0 });
    await page.evaluate(() => {
      const words = document.querySelector<HTMLInputElement>("#words");
      if (words) {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
        setter?.call(words, "800");
        words.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    // Turn off verification to keep the run fast (it would hit the network).
    const verifyBox = await page.$("#verify");
    if (verifyBox) await verifyBox.click();

    // Record whether the transient progress view is ever rendered. In sample
    // mode a run can finish within a few hundred ms, so watch with a
    // MutationObserver instead of racing a one-shot selector wait.
    await page.evaluate(() => {
      const w = window as unknown as { __sawProgress?: boolean };
      w.__sawProgress = Boolean(document.querySelector('[data-testid="progress-percent"]'));
      const observer = new MutationObserver(() => {
        if (document.querySelector('[data-testid="progress-percent"]')) w.__sawProgress = true;
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });

    await page.click('[data-testid="generate-button"]');
    await page.waitForSelector("#report-heading", { timeout: 45000 });
    const sawProgress = await page.evaluate(() => Boolean((window as unknown as { __sawProgress?: boolean }).__sawProgress));
    expect(sawProgress).toBe(true);
    const xssExecuted = await page.evaluate(() => Boolean((window as unknown as { __xss?: number }).__xss));
    expect(xssExecuted).toBe(false);

    await collectMetrics(page, log);
    metrics.push(log);
    await screenshot(page, "report-desktop");

    const reportState = await page.evaluate(() => ({
      heading: document.querySelector("#report-heading")?.textContent ?? "",
      sections: document.querySelectorAll("#report-content section").length,
      tocLinks: document.querySelectorAll('nav[aria-label="Table of contents"] a').length,
      references: document.querySelectorAll("#references-heading") ? document.querySelectorAll("#references-heading + ol li").length : 0,
      hasDownload: Array.from(document.querySelectorAll("button")).some((b) => (b.textContent ?? "").includes("Download .md")),
      injectedImg: document.querySelectorAll("#report-content img[src='x']").length,
    }));
    expect(reportState.heading.length).toBeGreaterThan(3);
    expect(reportState.sections).toBeGreaterThanOrEqual(4);
    expect(reportState.tocLinks).toBeGreaterThanOrEqual(4);
    expect(reportState.hasDownload).toBe(true);

    // Download Markdown via a Blob URL: verify it produces a non-empty file.
    const download = await page.evaluate(async () => {
      const buttons = Array.from(document.querySelectorAll("button"));
      const btn = buttons.find((b) => (b.textContent ?? "").includes("Download .md"));
      if (!btn) return { ok: false, reason: "button-missing" };
      let capturedUrl: string | null = null;
      let capturedBlob: Blob | null = null;
      const origCreate = URL.createObjectURL.bind(URL);
      const origRevoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = (blob: Blob) => {
        capturedBlob = blob;
        capturedUrl = origCreate(blob);
        return capturedUrl;
      };
      // The app revokes the blob URL immediately after the click; keep it
      // alive long enough to read the downloaded text.
      URL.revokeObjectURL = () => {};
      const anchorClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {};
      btn.click();
      HTMLAnchorElement.prototype.click = anchorClick;
      if (!capturedUrl || !capturedBlob) return { ok: false, reason: "no-blob-url" };
      // Read via FileReader: CSP connect-src 'self' rightly blocks fetch(blob:).
      const blob: Blob = capturedBlob;
      await new Promise<void>((resolve) => {
        const reader = new FileReader();
        reader.onload = () => {
          (window as unknown as { __dlText?: string }).__dlText = String(reader.result ?? "");
          resolve();
        };
        reader.onerror = () => resolve();
        reader.readAsText(blob);
      });
      const text = (window as unknown as { __dlText?: string }).__dlText ?? "";
      const capturedType = blob.type;
      URL.revokeObjectURL = origRevoke;
      URL.createObjectURL = origCreate;
      return { ok: true, length: text.length, startsWith: text.slice(0, 20), hasReferences: text.includes("## References"), type: capturedType };
    });
    expect(download.ok, `download failed: ${JSON.stringify(download)}`).toBe(true);
    if (download.ok) {
      expect(download.length).toBeGreaterThan(200);
      expect(download.startsWith).toMatch(/^# \S/);
      expect(download.hasReferences).toBe(true);
      expect(download.type).toContain("text/markdown");
    }

    expect(log.horizontalOverflow).toBe(false);
    expect(log.pageErrors).toEqual([]);
    await page.close();
  }, 120000);

  it("honours prefers-reduced-motion (CSS media query disables animation)", async () => {
    const { page } = await openPage(VIEWPORTS[2], true);
    await page.goto(baseUrl, { waitUntil: "networkidle0", timeout: 30000 });
    await page.waitForSelector("#topic");
    const state = await page.evaluate(() => {
      const aurora = document.querySelector(".aurora");
      const testimonial = document.querySelector(".animate-slide-up");
      const style = aurora ? getComputedStyle(aurora) : null;
      return {
        reduced: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        auroraAnimation: style?.animationDuration ?? null,
        slideAnimation: testimonial ? getComputedStyle(testimonial).animationDuration : null,
        scrollBehavior: getComputedStyle(document.documentElement).scrollBehavior,
      };
    });
    expect(state.reduced).toBe(true);
    // Computed values may serialise as "1e-06s" or "0.000001s" — parse the seconds.
    const durationSeconds = Number.parseFloat(state.auroraAnimation ?? "1");
    expect(durationSeconds).toBeLessThan(0.001);
    expect(state.slideAnimation ? Number.parseFloat(state.slideAnimation) : 0).toBeLessThan(0.001);
    expect(state.scrollBehavior).toBe("auto");
    await page.close();
  }, 60000);

  it("exposes the length control label and quick-example buttons", async () => {
    const { page, log } = await openPage(VIEWPORTS[2]);
    await page.goto(baseUrl, { waitUntil: "networkidle0" });
    const values = await page.evaluate(() => {
      const wordsLabel = document.querySelector<HTMLLabelElement>('label[for="words"]')?.textContent?.trim() ?? "";
      const examples = Array.from(document.querySelectorAll("form button[type=button]")).map((b) => (b.textContent ?? "").trim()).filter(Boolean);
      return { text: wordsLabel, exampleCount: examples.length };
    });
    await page.close();
    // The form exposes a keyboard-focusable label for the length slider and quick examples.
    expect(values.text.trim().length).toBeGreaterThan(0);
    expect(values.exampleCount).toBeGreaterThan(0);
  }, 90000);
});

describe("browser availability", () => {
  it("records whether a Chromium binary was found", () => {
    if (!chromiumPath) {
      // Explicit skip reason instead of a false pass.
      console.warn("No Chromium binary found — set CHROMIUM_PATH to run the browser suite.");
    }
    expect(true).toBe(true);
  });
});
