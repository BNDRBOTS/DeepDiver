/**
 * Environment-driven configuration. All reads happen here so routes and
 * services never touch process.env directly, and tests can build custom
 * configs without mutating globals.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export type NodeEnv = "development" | "production" | "test";

/**
 * AI execution mode — an explicit runtime decision, never a silent fallback:
 *   "live"   — reports are written by the configured model (OPENAI_API_KEY required).
 *   "sample" — reports are produced by the explicitly-configured local sample
 *              engine and labelled as such in every response.
 */
export type AiMode = "live" | "sample";

export interface AppConfig {
  nodeEnv: NodeEnv;
  isProduction: boolean;
  port: number;
  appUrl: string;
  /** Explicit AI mode. Derived from env: AI_MODE, else live iff OPENAI_API_KEY is set. */
  aiMode: AiMode;
  /** How aiMode was chosen: "explicit" (AI_MODE set), "key" (key present), "default" (no key). */
  aiModeSource: "explicit" | "key" | "default";
  openaiApiKey: string | null;
  openaiModel: string;
  stripeSecretKey: string | null;
  stripeWebhookSecret: string | null;
  sessionSecret: string;
  sessionSecretEphemeral: boolean;
  databaseUrl: string | null;
  pgliteDataDir: string;
  productPriceCents: number;
  productCurrency: string;
  productName: string;
  /** When false, requires a completed purchase before /api/generate. */
  freeAccess: boolean;
  dataDir: string;
  chromiumPath: string | null;
  scraperAllowPrivateHosts: boolean;
}

const SESSION_COOKIE = "dd_session";
const ANON_COOKIE = "dd_anon";

function parseBool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined) return fallback;
  return /^(1|true|yes|on)$/i.test(v.trim());
}

/** Read SESSION_SECRET, or generate & persist one for local development. */
function resolveSessionSecret(isProduction: boolean, dataDir: string): { secret: string; ephemeral: boolean } {
  const fromEnv = process.env.SESSION_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 32) return { secret: fromEnv, ephemeral: false };
  if (fromEnv && fromEnv.length > 0 && fromEnv.length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 characters long");
  }
  if (isProduction) {
    throw new Error(
      "SESSION_SECRET is required in production. Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }
  // Development convenience: persist a random secret next to the embedded DB.
  const secretFile = path.join(dataDir, ".session-secret");
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, "utf8").trim();
      if (existing.length >= 32) return { secret: existing, ephemeral: false };
    }
    fs.mkdirSync(dataDir, { recursive: true });
    const generated = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return { secret: generated, ephemeral: false };
  } catch {
    return { secret: crypto.randomBytes(32).toString("hex"), ephemeral: true };
  }
}

/**
 * Resolve AI mode. AI_MODE is authoritative when set ("live" | "sample").
 * When unset, a configured OPENAI_API_KEY selects live mode; with no key the
 * deployment explicitly runs in sample mode (zero-config sample mode) and says
 * so in /api/health and /api/config. A malformed AI_MODE is a boot error.
 */
export function resolveAiMode(env: NodeJS.ProcessEnv, openaiApiKey: string | null): { aiMode: AiMode; source: "explicit" | "key" | "default" } {
  const raw = env.AI_MODE?.trim().toLowerCase();
  if (raw) {
    if (raw !== "live" && raw !== "sample") {
      throw new Error(`AI_MODE must be "live" or "sample" (got "${env.AI_MODE}")`);
    }
    if (raw === "live" && !openaiApiKey) {
      throw new Error("AI_MODE=live requires OPENAI_API_KEY to be set");
    }
    return { aiMode: raw, source: "explicit" };
  }
  if (openaiApiKey) return { aiMode: "live", source: "key" };
  return { aiMode: "sample", source: "default" };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = (env.NODE_ENV === "production" ? "production" : env.NODE_ENV === "test" ? "test" : "development") as NodeEnv;
  const isProduction = nodeEnv === "production";
  const dataDir = env.DATA_DIR?.trim() || path.join(process.cwd(), "data");
  const openaiApiKey = env.OPENAI_API_KEY?.trim() || null;
  const stripeSecretKey = env.STRIPE_SECRET_KEY?.trim() || null;

  const port = Number.parseInt(env.PORT || "5000", 10);
  const { secret, ephemeral } = resolveSessionSecret(isProduction, dataDir);
  const { aiMode, source: aiModeSource } = resolveAiMode(env, openaiApiKey);

  return {
    nodeEnv,
    isProduction,
    port: Number.isFinite(port) ? port : 5000,
    appUrl: (env.APP_URL?.trim() || `http://localhost:${Number.isFinite(port) ? port : 5000}`).replace(/\/$/, ""),
    aiMode,
    aiModeSource,
    openaiApiKey,
    openaiModel: env.OPENAI_MODEL?.trim() || "gpt-4o",
    stripeSecretKey,
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || null,
    sessionSecret: secret,
    sessionSecretEphemeral: ephemeral,
    databaseUrl: env.DATABASE_URL?.trim() || null,
    pgliteDataDir: env.PGLITE_DATA_DIR?.trim() || path.join(dataDir, "pglite"),
    productPriceCents: 1999,
    productCurrency: "usd",
    productName: "DeepDiver Lifetime Access",
    freeAccess: !stripeSecretKey,
    dataDir,
    chromiumPath: env.CHROMIUM_PATH?.trim() || null,
    scraperAllowPrivateHosts: parseBool(env.SCRAPER_ALLOW_PRIVATE_HOSTS, false),
  };
}

export { SESSION_COOKIE, ANON_COOKIE };
