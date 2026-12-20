/**
 * Signed-cookie sessions + CSRF double-submit protection.
 *
 * Session cookie `dd_session` holds a compact, HMAC-SHA256–signed payload
 * { uid, iat }. It is httpOnly, SameSite=Lax, Secure in production, and the
 * signature is verified on every request with a timing-safe comparison.
 *
 * CSRF: every state-changing /api request (POST/PUT/PATCH/DELETE) must echo
 * the `dd_csrf` cookie value in the `X-CSRF-Token` header. The cookie is
 * readable by same-origin JS only, so cross-site forms cannot forge the header.
 * Origin is additionally checked when present.
 */
import crypto from "node:crypto";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { AppConfig } from "./config";
import { SESSION_COOKIE } from "./config";
import { HttpError } from "./utils/errors";

export const CSRF_COOKIE = "dd_csrf";
export const CSRF_HEADER = "x-csrf-token";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface SessionPayload {
  uid: number;
  iat: number;
}

function sign(secret: string, value: string): string {
  return crypto.createHmac("sha256", secret).update(value).digest("base64url");
}

export function serializeSession(secret: string, payload: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(secret, body)}`;
}

export function parseSession(secret: string, token: string | undefined): SessionPayload | null {
  if (!token) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = sign(secret, body);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    const { uid, iat } = parsed as Record<string, unknown>;
    if (typeof uid !== "number" || !Number.isInteger(uid) || uid <= 0) return null;
    if (typeof iat !== "number" || !Number.isFinite(iat)) return null;
    if (Date.now() - iat > SESSION_TTL_MS) return null;
    return { uid, iat };
  } catch {
    return null;
  }
}

/** Cookies are Secure only when the deployment is actually served over HTTPS. */
export function cookieSecure(config: Pick<AppConfig, "isProduction" | "appUrl">): boolean {
  return config.isProduction && /^https:\/\//i.test(config.appUrl);
}

export function setSessionCookie(res: Response, config: AppConfig, uid: number): void {
  const token = serializeSession(config.sessionSecret, { uid, iat: Date.now() });
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSecure(config),
    path: "/",
    maxAge: SESSION_TTL_MS,
  });
}

export function clearSessionCookie(res: Response, config: AppConfig): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: "lax", secure: cookieSecure(config), path: "/" });
}

/** Attach the authenticated user id (or null) to res.locals. */
export function sessionMiddleware(config: AppConfig): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const payload = parseSession(config.sessionSecret, req.cookies?.[SESSION_COOKIE]);
    res.locals.userId = payload?.uid ?? null;
    const existingCsrf = req.cookies?.[CSRF_COOKIE];
    const csrfToken = typeof existingCsrf === "string" && /^[a-f0-9]{32,128}$/.test(existingCsrf) ? existingCsrf : crypto.randomBytes(24).toString("hex");
    if (csrfToken !== existingCsrf) {
      res.cookie(CSRF_COOKIE, csrfToken, {
        httpOnly: false, // must be readable by same-origin JS
        sameSite: "lax",
        secure: cookieSecure(config),
        path: "/",
        maxAge: SESSION_TTL_MS,
      });
    }
    res.locals.csrfToken = csrfToken;
    next();
  };
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Routes that cannot carry a CSRF header: payment-provider webhooks are
 * server-to-server POSTs authenticated by their signature (Stripe signs the
 * raw body), not by a browser cookie. Exempting them here is required for the
 * webhook to work at all; the signature check inside the handler is the
 * authentication and a forged request is rejected with 400.
 */
const CSRF_EXEMPT_PREFIXES = ["/api/webhook"];

/** Enforce CSRF double-submit + same-origin for state-changing /api requests. */
export function csrfProtection(config: AppConfig): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method)) return next();
    if (!req.path.startsWith("/api")) return next();
    if (CSRF_EXEMPT_PREFIXES.some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`))) return next();

    const allowedOrigins = new Set<string>();
    try {
      allowedOrigins.add(new URL(config.appUrl).origin);
    } catch {
      /* APP_URL may be malformed in dev; fall back to Host header */
    }
    const host = req.get("host");
    if (host) {
      allowedOrigins.add(`${req.protocol}://${host}`);
      if (host.startsWith("localhost") || host.startsWith("127.0.0.1")) allowedOrigins.add(`http://${host}`);
    }
    const origin = req.get("origin");
    const sameOrigin = !origin || allowedOrigins.has(origin);
    if (!sameOrigin) {
      return next(new HttpError(403, "Cross-origin request blocked", "bad_origin"));
    }

    const cookieToken = req.cookies?.[CSRF_COOKIE];
    const headerToken = req.get(CSRF_HEADER);
    if (typeof cookieToken !== "string" || typeof headerToken !== "string" || cookieToken.length < 32 || cookieToken !== headerToken) {
      return next(new HttpError(403, "Missing or invalid CSRF token", "csrf_failed"));
    }
    return next();
  };
}

export function getUserId(res: Response): number | null {
  const id = res.locals.userId;
  return typeof id === "number" && Number.isInteger(id) && id > 0 ? id : null;
}
