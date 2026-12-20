/**
 * Idempotency middleware backed by the idempotency_keys table.
 *
 * Usage:
 *   app.post("/api/generate", requireIdempotency(storage, "generate"), handler)
 *
 * Behaviour:
 *   - Requests with no Idempotency-Key header pass straight through.
 *   - First request with a key → key claimed in DB, handler runs. If the
 *     handler sends a 2xx JSON response, that status + body are stored.
 *     Any error response (4xx/5xx) keeps the response but RELEASES the key so
 *     the client can correct the request and retry with the same key.
 *   - Replay with the same key + same body → stored response returned verbatim
 *     with header `Idempotent-Replayed: true`.
 *   - Same key + different body → 409 idempotency_conflict.
 *   - In-flight duplicate → 409 idempotency_in_progress (do not double-run).
 */
import type { Request, Response, NextFunction, RequestHandler } from "express";
import crypto from "node:crypto";
import type { Storage } from "../storage";
import { HttpError } from "./errors";

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}

export function hashRequest(req: Request): string {
  const material = stableStringify({
    method: req.method,
    path: req.originalUrl,
    body: req.body ?? null,
  });
  return crypto.createHash("sha256").update(material).digest("hex");
}

export function requireIdempotency(storage: Storage, scope: string): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const rawKey = req.header("Idempotency-Key")?.trim();
    if (!rawKey) return next();
    if (rawKey.length < 8 || rawKey.length > 128) {
      return next(new HttpError(400, "Idempotency-Key must be 8–128 characters", "invalid_idempotency_key"));
    }

    const requestHash = hashRequest(req);

    try {
      const { claimed, record } = await storage.claimIdempotency(scope, rawKey, requestHash);

      if (!claimed) {
        if (record.requestHash !== requestHash) {
          return next(new HttpError(409, "Idempotency-Key was already used with a different request body", "idempotency_conflict"));
        }
        if (record.state === "in_progress") {
          return next(new HttpError(409, "A request with this Idempotency-Key is still in progress", "idempotency_in_progress"));
        }
        res.setHeader("Idempotent-Replayed", "true");
        return res.status(record.statusCode ?? 200).json(record.responseJson ?? {});
      }

      // We own the key. Capture the JSON response before sending it.
      let finalized = false;
      const originalJson = res.json.bind(res);

      const finalize = async (statusCode: number, body: unknown) => {
        if (finalized) return;
        finalized = true;
        if (statusCode >= 400) {
          // Errors (validation, auth, transient 5xx) never lock a key: the
          // client may correct the request and retry with the same key.
          await storage.releaseIdempotency(scope, rawKey);
        } else {
          await storage.completeIdempotency(scope, rawKey, statusCode, body);
        }
      };

      res.json = ((body: unknown) => {
        const status = res.statusCode;
        finalize(status, body).catch(() => {
          /* persistence failure must not break the response */
        });
        return originalJson(body);
      }) as typeof res.json;

      // If the connection closes before any response, release the claim so a
      // retry isn't permanently stuck in "in_progress".
      res.on("close", () => {
        if (!finalized && !res.writableEnded) {
          storage.releaseIdempotency(scope, rawKey).catch(() => {});
        }
      });

      return next();
    } catch (err) {
      return next(err);
    }
  };
}
