/**
 * Optional headless browser launcher shared by the scraper and tests.
 *
 * Resolution order for the Chromium executable:
 *   1. explicit argument / CHROMIUM_PATH environment variable
 *   2. common system locations (chromium, chromium-browser, google-chrome)
 *
 * If nothing is found, `isBrowserAvailable()` returns false and the scraper
 * transparently falls back to its static HTTP engine.
 */
import fs from "node:fs";
import type { Browser } from "puppeteer-core";

const CANDIDATES = [
  process.env.CHROMIUM_PATH,
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
].filter((c): c is string => Boolean(c));

export function resolveChromiumPath(explicit?: string | null): string | null {
  const candidates = [explicit, ...CANDIDATES].filter((c): c is string => Boolean(c));
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

export function isBrowserAvailable(explicit?: string | null): boolean {
  return resolveChromiumPath(explicit) !== null;
}

let sharedBrowser: Browser | null = null;
let launching: Promise<Browser> | null = null;

export async function launchBrowser(explicitPath?: string | null): Promise<Browser> {
  if (sharedBrowser?.connected) return sharedBrowser;
  if (launching) return launching;
  const executablePath = resolveChromiumPath(explicitPath);
  if (!executablePath) {
    throw new Error("No Chromium/Chrome executable found. Set CHROMIUM_PATH to enable browser rendering.");
  }
  launching = (async () => {
    const puppeteer = await import("puppeteer-core");
    const browser = await puppeteer.default.launch({
      executablePath,
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--disable-gpu",
        "--hide-scrollbars",
        "--font-render-hinting=none",
        "--disable-background-networking",
      ],
    });
    sharedBrowser = browser;
    browser.on("disconnected", () => {
      if (sharedBrowser === browser) sharedBrowser = null;
    });
    return browser;
  })();
  try {
    return await launching;
  } finally {
    launching = null;
  }
}

export async function closeSharedBrowser(): Promise<void> {
  if (sharedBrowser) {
    const b = sharedBrowser;
    sharedBrowser = null;
    try {
      await b.close();
    } catch {
      /* already closed */
    }
  }
}
