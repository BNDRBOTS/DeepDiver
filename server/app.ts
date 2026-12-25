/**
 * Express application assembly. Exported as createApp() so tests can exercise
 * the real HTTP stack via supertest without binding a port.
 */
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import compression from "compression";
import cookieParser from "cookie-parser";
import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "./config";
import type { Storage } from "./storage";
import type { ResearchEngine } from "./utils/researchEngine";
import type { PaymentService } from "./payments";
import type { ScraperService } from "./utils/scraper";
import { createApiRouter } from "./routes";
import { createLogger, type Logger } from "./logger";

export interface AppDeps {
  config: AppConfig;
  storage: Storage;
  engine: ResearchEngine;
  payments: PaymentService;
  scraper: ScraperService;
  /** Absolute path to the built client (dist/public). */
  clientDistDir?: string;
  /** When true, skip static serving (tests). */
  serveClient?: boolean;
  logger?: Logger;
  verifyOptions?: import("./utils/factVerifier").VerifyOptions;
}

export function buildCsp(config: AppConfig, isDev: boolean): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    // Vite's dev client + React refresh need inline/eval in development only.
    "script-src": isDev ? ["'self'", "'unsafe-inline'", "'unsafe-eval'"] : ["'self'"],
    // Tailwind classes and framer-motion set style attributes (needs unsafe-inline).
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'", "data:"],
    "connect-src": isDev ? ["'self'", "ws:", "wss:"] : ["'self'"],
    "frame-ancestors": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "object-src": ["'none'"],
  };
  return Object.entries(directives)
    .map(([key, values]) => `${key} ${values.join(" ")}`)
    .join("; ");
}

export function createApp(deps: AppDeps): Express {
  const { config, logger = createLogger() } = deps;
  const app = express();
  const isDev = config.nodeEnv === "development";

  // Trust exactly one proxy hop (the platform's TLS terminator) so req.ip is the client.
  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  /* ── security headers ─────────────────────────────────────────────── */
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: Object.fromEntries(
          buildCsp(config, isDev)
            .split("; ")
            .map((d): [string, string[]] => {
              const [k, ...v] = d.split(" ");
              return [k, v];
            }),
        ),
      },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
      hsts: config.isProduction ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
      frameguard: { action: "deny" },
      noSniff: true,
    }),
  );
  app.use(compression());

  /* ── request logging: method, path, status, duration — never bodies ── */
  app.use((req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      if (req.path.startsWith("/api")) {
        logger.info(`${req.method} ${req.path} ${res.statusCode} ${Date.now() - start}ms`);
      }
    });
    next();
  });

  /* ── body parsing ─────────────────────────────────────────────────── */
  // Capture the raw body (needed for Stripe webhook signature verification).
  app.use(express.json({ limit: "256kb", verify: (req, _res, buf) => ((req as Request & { rawBody?: Buffer }).rawBody = buf) }));
  app.use(express.urlencoded({ extended: false, limit: "64kb" }));
  app.use(cookieParser());

  /* ── API ──────────────────────────────────────────────────────────── */
  app.use(
    createApiRouter({
      config,
      storage: deps.storage,
      engine: deps.engine,
      payments: deps.payments,
      scraper: deps.scraper,
      verifyOptions: deps.verifyOptions,
    }),
  );

  /* ── static client (production build) ─────────────────────────────── */
  if (deps.serveClient !== false) {
    const distDir = deps.clientDistDir ?? path.resolve(import.meta.dirname, "..", "dist", "public");
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          index: false,
          setHeaders: (res, filePath) => {
            if (/assets\/.+\.(js|css|woff2)$/.test(filePath)) {
              res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
            } else {
              res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
            }
          },
        }),
      );
      // index.html is templated once: {{APP_URL}} → the configured public origin.
      const indexTemplate = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
      const renderIndex = () => indexTemplate.replaceAll("{{APP_URL}}", config.appUrl.replace(/\/+$/, ""));
      app.get("/sitemap.xml", (_req, res) => {
        const base = config.appUrl.replace(/\/+$/, "");
        const today = new Date().toISOString().slice(0, 10);
        const urls = ["/", "/checkout"]
          .map((p) => `  <url><loc>${base}${p}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>${p === "/" ? "1.0" : "0.6"}</priority></url>`)
          .join("\n");
        res.type("application/xml").setHeader("Cache-Control", "public, max-age=3600");
        res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
      });
      app.get("*", (req, res, next) => {
        if (req.path.startsWith("/api")) return next();
        res.setHeader("Cache-Control", "no-store");
        res.type("html").send(renderIndex());
      });
    }
  }

  /* ── body-parser errors (malformed JSON / oversized payloads) ───────
   * express.json()/urlencoded() run before the router, so their errors
   * never reach the router-level JSON error handler. Convert them here to
   * the same {error, code} envelope instead of Express's HTML error page
   * (which would leak a stack trace outside production). */
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const e = err as { status?: number; type?: string } | null;
    if (e?.type === "entity.too.large" || e?.status === 413) {
      res.status(413).json({ error: "Request body too large", code: "payload_too_large" });
      return;
    }
    if (e?.status === 400 && (err instanceof SyntaxError || e?.type === "entity.parse.failed")) {
      res.status(400).json({ error: "Request body is not valid JSON", code: "invalid_json" });
      return;
    }
    next(err);
  });

  return app;
}
