/**
 * HTTP API.
 *
 * Security model
 *   - Session: HMAC-signed httpOnly cookie (server/auth.ts).
 *   - CSRF: double-submit header on every state-changing /api request.
 *   - Access: when Stripe is configured, report generation + status/read
 *     endpoints require a completed purchase tied to the session user. When
 *     Stripe is not configured (self-hosted mode) access is open and the
 *     /api/config endpoint says so.
 *   - Ownership: every session/report lookup is scoped to the session user;
 *     another user's ids return 404, never data.
 *   - Idempotency: POST /api/generate honours Idempotency-Key.
 *   - Errors: uniform { error, code } envelope; stack traces never leak.
 */
import express, { type NextFunction, type Request, type RequestHandler, type Response } from "express";
import rateLimit from "express-rate-limit";
import { ZodError } from "zod";
import type { AppConfig } from "./config";
import type { Storage } from "./storage";
import type { ResearchEngine } from "./utils/researchEngine";
import type { PaymentService } from "./payments";
import type { ScraperService } from "./utils/scraper";
import {
  checkoutRequestSchema,
  keysSetupSchema,
  reportRequestSchema,
  type ResearchSessionRow,
} from "@shared/schema";
import { autoSummarizer } from "./research/autoSummarizer";
import {
  initScraperSessionSchema,
  scrapeRequestSchema,
  transformRequestSchema,
  pseudocodeRequestSchema,
  renderRequestSchema,
} from "@shared/scraperSchema";
import {
  badRequest,
  conflict,
  formatZodError,
  HttpError,
  notFound,
  paymentRequired,
  toHttpError,
} from "./utils/errors";
import { requireIdempotency } from "./utils/idempotency";
import { clearSessionCookie, csrfProtection, getUserId, sessionMiddleware, setSessionCookie } from "./auth";
import { extractClaims, verifyClaims, summarizeRun, type VerifyOptions } from "./utils/factVerifier";

export interface RouteDeps {
  config: AppConfig;
  storage: Storage;
  engine: ResearchEngine;
  payments: PaymentService;
  scraper: ScraperService;
  verifyOptions?: VerifyOptions;
}

const isProd = (config: AppConfig) => config.isProduction;

/** Every response is JSON; helpers centralize the envelope. */
function sendError(res: Response, err: unknown): void {
  const httpErr = toHttpError(err);
  const status = httpErr instanceof HttpError ? httpErr.status : 500;
  const code = httpErr instanceof HttpError ? httpErr.code : "internal_error";
  const message = status >= 500 && isProdSafe() ? "Internal server error" : httpErr.message;
  res.status(status).json({
    error: message,
    code,
    ...(httpErr instanceof HttpError && httpErr.details ? { details: httpErr.details } : {}),
  });
}
function isProdSafe(): boolean {
  return process.env.NODE_ENV === "production";
}

function parseNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) {
    const n = Number.parseInt(value, 10);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function createApiRouter(deps: RouteDeps): express.Router {
  const { config, storage, engine, payments, scraper } = deps;
  const router = express.Router();

  /* ── middleware order matters ─────────────────────────────────────── */

  router.use(sessionMiddleware(config));
  router.use(csrfProtection(config));

  // Rate limits: generous for polling, strict for costly generation.
  const readLimiter = rateLimit({
    windowMs: 60_000,
    limit: 240,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => !isProd(config),
    handler: (_req, res) => res.status(429).json({ error: "Too many requests, slow down", code: "rate_limited" }),
  });
  const writeLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => !isProd(config),
    handler: (_req, res) => res.status(429).json({ error: "Too many requests, slow down", code: "rate_limited" }),
  });
  const generateLimiter = rateLimit({
    windowMs: 60_000,
    limit: 5,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    skip: () => !isProd(config),
    handler: (_req, res) => res.status(429).json({ error: "Too many report requests. Try again in a minute.", code: "rate_limited" }),
  });
  router.use("/api", readLimiter);

  /* ── access control helper ────────────────────────────────────────── */

  const hasAccess = async (req: Request, res: Response): Promise<boolean> => {
    if (config.freeAccess) return true;
    const userId = getUserId(res);
    if (!userId) return false;
    const user = await storage.getUser(userId);
    return Boolean(user?.hasPaid);
  };

  const requireAccess: RequestHandler = async (req, res, next) => {
    try {
      if (await hasAccess(req, res)) return next();
      return next(paymentRequired());
    } catch (err) {
      return next(err);
    }
  };

  /** 404 unless the session belongs to the caller (or caller is admin-less open mode). */
  const loadOwnedSession = async (req: Request, res: Response): Promise<ResearchSessionRow> => {
    const sessionId = req.params.sessionId;
    if (!sessionId || sessionId.length > 128) throw badRequest("Session ID is required");
    const row = await storage.getResearchSession(sessionId);
    if (!row) throw notFound("Research session not found");
    const viewer = getUserId(res);
    // Ownership: a session with an owner is only visible to that owner.
    // Sessions created while unauthenticated (free mode) have userId null and are visible to all.
    if (row.userId !== null && row.userId !== viewer) throw notFound("Research session not found");
    return row;
  };

  /* ── health & configuration ───────────────────────────────────────── */

  router.get("/api/health", async (_req, res) => {
    let dbOk = false;
    try {
      dbOk = await storage.ping();
    } catch {
      dbOk = false;
    }
    res.status(dbOk ? 200 : 503).json({
      status: dbOk ? "ok" : "degraded",
      db: dbOk,
      mode: config.aiMode,
      payments: payments.enabled ? "stripe" : "disabled",
      version: "2.0.0",
    });
  });

  router.get("/api/config", async (_req, res) => {
    res.json({
      aiMode: config.aiMode,
      model: config.aiMode === "live" ? config.openaiModel : "sample-mode",
      paymentsEnabled: payments.enabled,
      price: {
        amount: config.productPriceCents,
        currency: config.productCurrency,
        formatted: new Intl.NumberFormat("en-US", { style: "currency", currency: config.productCurrency.toUpperCase() }).format(config.productPriceCents / 100),
      },
      // maxWords matches shared/schema.ts reportRequestSchema (10,000, the
      // legacy bound) so the form never offers a value the API rejects.
      limits: { minWords: 500, maxWords: 10000, maxTopicChars: 300, maxAdditionalChars: 2000 },
    });
  });

  /* ── legacy key endpoints ──────────────────────────────────────────
   * The legacy UI asked a visitor to paste an OpenAI key and Lemon Squeezy
   * credentials into the page. Server-side keys are now environment
   * variables only (nothing a browser sends is ever persisted or used), so:
   *   - GET /api/keys/status reports whether the deployment is configured.
   *   - POST /api/keys/setup validates and refuses (403) instead of storing.
   */

  router.get("/api/keys/status", (_req, res) => {
    res.json({
      configured: Boolean(config.openaiApiKey) && payments.enabled,
      aiMode: config.aiMode,
      paymentsEnabled: payments.enabled,
    });
  });

  router.post("/api/keys/setup", (req, res) => {
    try {
      keysSetupSchema.parse(req.body ?? {});
      res.status(403).json({
        error:
          "API keys are configured on the server with environment variables (OPENAI_API_KEY, STRIPE_SECRET_KEY) and are never accepted from the browser.",
        code: "keys_managed_by_env",
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  /* ── session & purchase status ────────────────────────────────────── */

  router.get("/api/purchase-status", async (_req, res) => {
    const userId = getUserId(res);
    let purchased = false;
    let email: string | null = null;
    if (userId) {
      const user = await storage.getUser(userId);
      purchased = Boolean(user?.hasPaid);
      email = user?.email ?? null;
    }
    res.json({ purchased, email, paymentsEnabled: payments.enabled, freeAccess: config.freeAccess });
  });

  router.post("/api/logout", async (_req, res) => {
    clearSessionCookie(res, config);
    res.json({ success: true });
  });

  /* ── checkout ─────────────────────────────────────────────────────── */

  router.post("/api/checkout", writeLimiter, async (req, res) => {
    try {
      if (!payments.enabled) {
        throw conflict("Payments are not configured on this deployment; access is already open.", "payments_disabled");
      }
      const body = checkoutRequestSchema.parse(req.body);
      const result = await payments.createCheckout(body.email);
      // Bind the session cookie to the purchasing user before redirecting.
      const user = await storage.getUserByEmail(body.email);
      if (user) setSessionCookie(res, config, user.id);
      res.json({ url: result.url, sessionId: result.sessionId });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get("/api/checkout/verify", async (req, res) => {
    try {
      if (!payments.enabled) {
        res.json({ status: "completed", purchased: true, freeAccess: true });
        return;
      }
      const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : "";
      if (!sessionId || sessionId.length > 256) throw badRequest("session_id is required");
      const verification = await payments.verifyAndComplete(sessionId);
      if (verification.userId) {
        setSessionCookie(res, config, verification.userId);
      }
      res.json({
        status: verification.status,
        purchased: verification.purchased,
        freeAccess: false,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  /* ── legacy checkout endpoints ─────────────────────────────────────
   * Same paths and body shapes the original client used, minus the unsafe
   * parts: no unsigned `user_id` cookie, no "gumroad" placeholder that granted
   * access without a payment, and no bypass for missing email.
   */

  const legacyCheckout = async (req: Request, res: Response): Promise<void> => {
    try {
      const emailInput = (req.body ?? {}).email;
      if (typeof emailInput !== "string" || emailInput.trim().length === 0) {
        res.status(400).json({ error: "Email is required" });
        return;
      }
      const body = checkoutRequestSchema.parse({ email: emailInput, processor: (req.body ?? {}).processor });
      if (body.processor === "gumroad") {
        res.status(400).json({
          error: "Gumroad checkout is not supported. Use processor \"stripe\" or POST /api/checkout.",
          code: "processor_unsupported",
        });
        return;
      }
      if (!payments.enabled) {
        throw conflict("Payments are not configured on this deployment; access is already open.", "payments_disabled");
      }
      const result = await payments.createCheckout(body.email);
      const user = await storage.getUserByEmail(body.email);
      if (user) setSessionCookie(res, config, user.id);
      res.json({ url: result.url, sessionId: result.sessionId });
    } catch (err) {
      sendError(res, err);
    }
  };

  router.post("/api/create-checkout-session", writeLimiter, legacyCheckout);
  router.post("/api/create-gumroad-checkout", writeLimiter, async (req, res) => {
    const emailInput = (req.body ?? {}).email;
    if (typeof emailInput !== "string" || emailInput.trim().length === 0) {
      res.status(400).json({ error: "Email is required" });
      return;
    }
    res.status(400).json({
      error: "Gumroad checkout is not supported. Use processor \"stripe\" or POST /api/checkout.",
      code: "processor_unsupported",
    });
  });

  /**
   * Legacy redirect target after Stripe Checkout. Verifies the session with
   * Stripe (idempotent, same code path as /api/checkout/verify), binds the
   * signed session cookie to the paying user, then redirects to `/`.
   */
  router.get("/api/checkout/success", async (req, res) => {
    try {
      const sessionId = typeof req.query.session_id === "string" ? req.query.session_id : "";
      if (!sessionId || sessionId.length > 256) {
        res.status(400).json({ error: "Invalid session ID" });
        return;
      }
      if (!payments.enabled) {
        res.redirect("/");
        return;
      }
      if (sessionId.startsWith("gumroad_")) {
        res.status(400).json({ error: "Payment not completed", code: "processor_unsupported" });
        return;
      }
      const verification = await payments.verifyAndComplete(sessionId);
      if (!verification.purchased) {
        res.status(400).json({ error: "Payment not completed", code: "payment_pending" });
        return;
      }
      if (verification.userId) setSessionCookie(res, config, verification.userId);
      res.redirect("/");
    } catch (err) {
      sendError(res, err);
    }
  });

  const stripeWebhook = async (req: Request, res: Response): Promise<void> => {
    try {
      if (!payments.enabled) {
        res.json({ received: true, ignored: "payments_disabled" });
        return;
      }
      // The raw body is attached by the app-level express.json() verify hook
      // (see server/app.ts) before the JSON parser consumes it.
      const raw = (req as Request & { rawBody?: Buffer }).rawBody ?? (typeof req.body === "string" ? req.body : Buffer.from(JSON.stringify(req.body ?? {})));
      const result = await payments.handleWebhook(raw, req.header("stripe-signature"));
      res.json(result);
    } catch (err) {
      // Invalid signature / verification failure → 400 so Stripe retries appropriately.
      res.status(400).json({ received: false, error: err instanceof Error ? err.message : "Webhook error", code: "webhook_invalid" });
    }
  };

  router.post("/api/webhook/stripe", stripeWebhook);
  // Legacy path (the original webhook URL). Same handler, same signature check.
  router.post("/api/webhook", stripeWebhook);

  /* ── research generation ──────────────────────────────────────────── */

  const idempotentGenerate = requireIdempotency(storage, "generate");

  router.post("/api/generate", generateLimiter, requireAccess, idempotentGenerate, async (req, res) => {
    try {
      const parsed = reportRequestSchema.parse(req.body);
      const userId = getUserId(res);
      const { sessionId, initialStatus } = await engine.start({
        request: parsed,
        userId,
        idempotencyKey: req.header("Idempotency-Key")?.trim() ?? null,
      });
      res.status(202).json({ sessionId, status: initialStatus });
    } catch (err) {
      if (err instanceof ZodError) {
        res.status(400).json({ error: formatZodError(err), code: "validation_failed" });
        return;
      }
      sendError(res, err);
    }
  });

  router.get("/api/research-status/:sessionId", requireAccess, async (req, res) => {
    try {
      await loadOwnedSession(req, res);
      const status = await engine.getStatus(req.params.sessionId);
      if (!status) throw notFound("Research session not found");
      res.json({ status });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get("/api/research-report/:sessionId", requireAccess, async (req, res) => {
    try {
      await loadOwnedSession(req, res);
      const report = await engine.getReport(req.params.sessionId);
      if (!report) throw conflict("Report is not ready yet", "report_not_ready");
      const status = await engine.getStatus(req.params.sessionId);
      // Legacy query options: ?summary=true&summaryFormat=text|json&summaryLength=200
      let summary: string | null = null;
      if (req.query.summary === "true") {
        const format = req.query.summaryFormat === "json" ? "json" : "text";
        const parsedLength = parseNumber(req.query.summaryLength);
        const maxLength = parsedLength && parsedLength > 0 ? Math.min(5000, parsedLength) : 200;
        summary = autoSummarizer.summarize(report, { maxLength, format, includeMetadata: true });
      }
      res.json({ content: report, status, ...(summary !== null ? { summary } : {}) });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get("/api/verification-status/:sessionId", requireAccess, async (req, res) => {
    try {
      await loadOwnedSession(req, res);
      const verification = await engine.getVerification(req.params.sessionId);
      if (!verification || !verification.enabled) {
        // Legacy status vocabulary: "not_enabled" when fact checking was off.
        res.json({ verification: { enabled: false, status: "not_enabled", progress: 0 } });
        return;
      }
      res.json({
        verification: {
          ...verification,
          status: verification.status === "in_progress" ? "in-progress" : verification.status,
        },
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get("/api/reports", async (req, res) => {
    try {
      const userId = getUserId(res);
      if (!userId) {
        res.json({ reports: [] });
        return;
      }
      const rows = await storage.getReportsByUserId(userId);
      res.json({
        reports: rows.map((r) => ({
          id: r.id,
          sessionId: r.sessionId,
          title: r.title,
          topic: r.topic,
          wordCount: r.wordCount,
          createdAt: r.createdAt,
          verificationEnabled: r.verificationEnabled,
        })),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get("/api/reports/:id", async (req, res) => {
    try {
      const id = parseNumber(req.params.id);
      if (id === null || id <= 0) throw badRequest("Invalid report id");
      const row = await storage.getReport(id);
      const viewer = getUserId(res);
      if (!row || (row.userId !== null && row.userId !== viewer)) throw notFound("Report not found");
      res.json({ report: row });
    } catch (err) {
      sendError(res, err);
    }
  });

  /* ── scraper pipeline ─────────────────────────────────────────────── */

  router.use("/api/scraper", requireAccess);

  router.post("/api/scraper/sessions", async (req, res) => {
    try {
      initScraperSessionSchema.parse(req.body ?? {});
      const sessionId = scraper.initSession(scraperOwner(res));
      res.status(201).json({ sessionId });
    } catch (err) {
      sendError(res, err);
    }
  });

  /** Legacy alias: original path and 200 status. */
  router.post("/api/scraper/init", async (req, res) => {
    try {
      initScraperSessionSchema.parse(req.body ?? {});
      const sessionId = scraper.initSession(scraperOwner(res));
      res.json({ sessionId, message: "Scraping session initialized successfully" });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post("/api/scraper/scrape", writeLimiter, async (req, res) => {
    try {
      const body = scrapeRequestSchema.parse(req.body);
      const { jobId, result } = await scraper.scrapeNow(body.sessionId, scraperOwner(res), body.url, body.config);
      res.json({ jobId, result });
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 404) {
        res.status(404).json({ error: (err as Error).message, code: "session_not_found" });
        return;
      }
      if ((err as Error).name === "UnsafeUrlError") {
        res.status(400).json({ error: (err as Error).message, code: "unsafe_url" });
        return;
      }
      if (/abort|timed out|timeout|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|fetch failed|Upstream responded with HTTP/i.test((err as Error).message ?? "")) {
        res.status(502).json({ error: "Upstream request failed", code: "upstream_error" });
        return;
      }
      sendError(res, err);
    }
  });

  router.post("/api/scraper/transform", writeLimiter, async (req, res) => {
    try {
      const body = transformRequestSchema.parse(req.body);
      const { jobId, results } = await scraper.transform(body.sessionId, scraperOwner(res), body.transformations);
      res.json({ jobId, results });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post("/api/scraper/pseudocode", writeLimiter, async (req, res) => {
    try {
      const body = pseudocodeRequestSchema.parse(req.body);
      const { jobId, results } = scraper.pseudocode(body.sessionId, scraperOwner(res), body.options);
      res.json({ jobId, results });
    } catch (err) {
      sendError(res, err);
    }
  });

  router.post("/api/scraper/render", writeLimiter, async (req, res) => {
    try {
      const body = renderRequestSchema.parse(req.body);
      const { jobId, result } = scraper.render(body.sessionId, scraperOwner(res), body.options);
      res.json({ jobId, result });
    } catch (err) {
      sendError(res, err);
    }
  });

  /**
   * Scraper ownership: a session created while unauthenticated has userId 0
   * (the same synthetic owner used at creation). Authenticated sessions are
   * only visible to that user. A mismatched owner always yields 404.
   */
  const scraperOwner = (res: Response): number => getUserId(res) ?? 0;

  router.get("/api/scraper/status/:sessionId", async (req, res) => {
    try {
      res.json(scraper.status(req.params.sessionId, scraperOwner(res)));
    } catch (err) {
      sendError(res, err);
    }
  });

  router.get("/api/scraper/results/:sessionId", async (req, res) => {
    try {
      const progress = scraper.progress(req.params.sessionId, scraperOwner(res));
      let summary: string | null = null;
      if (req.query.summary === "true" && progress.completed === true) {
        const format = req.query.summaryFormat === "json" ? "json" : "text";
        const parsedLength = parseNumber(req.query.summaryLength);
        const maxLength = parsedLength && parsedLength > 0 ? Math.min(5000, parsedLength) : 200;
        summary = autoSummarizer.summarize(progress.results ?? {}, { maxLength, format, includeMetadata: true });
      }
      res.json({ ...progress, ...(summary !== null ? { summary } : {}) });
    } catch (err) {
      sendError(res, err);
    }
  });

  /* ── verify arbitrary text (public helper for the UI) ──────────────── */

  router.post("/api/verify-text", writeLimiter, async (req, res) => {
    try {
      const text = typeof req.body?.text === "string" ? req.body.text : "";
      if (!text.trim() || text.length > 20_000) throw badRequest("Provide text between 1 and 20,000 characters");
      const claims = extractClaims(text, 5);
      const run = await verifyClaims(text, { ...deps.verifyOptions, maxClaims: 5 });
      res.json({ claims, summary: summarizeRun(run), verifiedCount: run.verifiedCount, sourceCount: run.sourceCount });
    } catch (err) {
      sendError(res, err);
    }
  });

  /* ── 404 for unknown API routes ───────────────────────────────────── */

  router.use("/api", (_req, res) => {
    res.status(404).json({ error: "Endpoint not found", code: "not_found" });
  });

  /* ── centralized error handler ────────────────────────────────────── */

  const errorHandler = (err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
    if (res.headersSent) return;
    sendError(res, err);
  };
  router.use(errorHandler);

  return router;
}

