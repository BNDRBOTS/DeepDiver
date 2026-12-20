/** Types for the scraper pipeline (scrape → transform → pseudocode → render). */

export interface ScraperConfig {
  waitForJs?: boolean;
  timeout?: number;
  waitForSelector?: string;
  userAgent?: string;
  /** Legacy option: extra request headers (applied by both engines). */
  headers?: Record<string, string>;
  captureScreenshot?: boolean;
  extractElements?: {
    selector: string;
    name: string;
    type: "text" | "html" | "attribute" | "exists";
    attribute?: string;
  }[];
  extractMetadata?: boolean;
}

export interface ScrapingResult {
  url: string;
  html: string;
  text: string;
  title: string;
  metadata: {
    og: Record<string, string>;
    meta: Record<string, string>;
    links: { url: string; text: string; isInternal: boolean }[];
    images: { url: string; alt: string; width?: number; height?: number }[];
  };
  extractions: Record<string, string | boolean | null>;
  screenshot?: string;
  /** Which engine produced the result. */
  renderer?: "http" | "browser";
  /** Short human-readable digest of the scraped content. */
  summary?: string;
  timestamps: { start: number; end: number; duration: number };
  error?: { message: string; code?: string };
}

export interface TransformationOperation {
  type: "filter" | "extract" | "replace" | "split" | "join" | "map";
  target: string;
  options: Record<string, unknown>;
  outputField: string;
}

export interface TransformationResult {
  outputField: string;
  transformationType: string;
  sourceUrl: string;
  transformedData: unknown;
  timestamps: { start: number; end: number; duration: number };
  error?: { message: string; code?: string };
}

/**
 * Legacy code defaulted the timeout to 30s; the hardened build uses 15s so a
 * hostile or stalled upstream cannot pin a worker for half a minute. Callers
 * can still pass `timeout` explicitly (the schema caps it at 60s).
 */
export const DEFAULT_SCRAPER_CONFIG: Required<Pick<ScraperConfig, "waitForJs" | "timeout" | "extractMetadata" | "captureScreenshot">> = {
  waitForJs: true,
  timeout: 15000,
  extractMetadata: true,
  captureScreenshot: false,
};

export const DEFAULT_SCRAPING_RESULT: ScrapingResult = {
  url: "",
  html: "",
  text: "",
  title: "",
  metadata: { og: {}, meta: {}, links: [], images: [] },
  extractions: {},
  timestamps: { start: 0, end: 0, duration: 0 },
};

export const DEFAULT_TRANSFORMATION_RESULT: TransformationResult = {
  outputField: "",
  transformationType: "",
  sourceUrl: "",
  transformedData: null,
  timestamps: { start: 0, end: 0, duration: 0 },
};
