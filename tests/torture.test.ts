/**
 * Torture suite: adversarial, real-stack tests with no environment required.
 *
 * Everything here runs against the real Express app, a real (embedded)
 * Postgres database, the real scraper engine fetching from a real local HTTP
 * server, and the real OpenAI SDK pointed at a local stub HTTP server. The
 * only substituted component is the language model in configurations that
 * explicitly select the shipped SampleModelClient (AI_MODE=sample), which is
 * itself a real production code path.
 *
 * Covered: concurrent generation storms, Byzantine payloads, transport-level
 * abuse (malformed/oversized bodies), CSRF/session forgery, idempotency
 * races, cancellation/shutdown, DB trigger integrity, paid-mode access
 * control, scraper pipeline ordering + legacy queue parity, hostile upstreams
 * (redirect loops, stalls, huge/binary/error bodies), SSRF encoding zoo,
 * fact verification against really-fetched pages, model-client retry
 * semantics, and production rate limiting.
 */
import http from "node:http";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarness, type TestHarness } from "./helpers/testApp";
import { serializeSession } from "../server/auth";
import {
  SampleModelClient,
  OpenAiModelClient,
  createModelClient,
  ModelError,
  type ModelRequest,
} from "../server/utils/modelClient";
import { ResearchEngine } from "../server/utils/researchEngine";
import { assertSafeUrl, UnsafeUrlError } from "../server/utils/urlGuard";
import { createScraperService, ScraperError } from "../server/utils/scraper";
import { scrape } from "../server/utils/scraper/webScraper";
import { extractClaims, scoreOverlap, verifyClaims, summarizeRun } from "../server/utils/factVerifier";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const CLAIM_SENTENCE =
  "Renewable energy accounted for 38 percent of global electricity generation in 2023, according to the International Energy Agency report.";

const FIXTURE_HTML = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Torture Fixture Page</title></head>
<body>
  <header><h1 id="top">Fixture heading</h1></header>
  <main>
    <p class="lead">${CLAIM_SENTENCE}</p>
    <p>First paragraph with <strong>bold</strong> text and a <a href="https://example.com/ref">link</a>.</p>
    <ul><li>Item one</li><li>Item two</li></ul>
  </main>
</body>
</html>`;

let fixtureServer: http.Server;
let fixtureBase = "";
let stubServer: http.Server;
let stubBase = "";
type StubMode = "ok" | "fenced" | "prose" | "garbage" | "empty" | "flaky500" | "bad400";
let stubMode: StubMode = "ok";
let stubHits = 0;
function resetStub(mode: StubMode) {
  stubMode = mode;
  stubHits = 0;
}

let free: TestHarness;
let paid: TestHarness;
let prod: TestHarness;

beforeAll(async () => {
  fixtureServer = http.createServer((req, res) => {
    const url = req.url ?? "/";
    if (url === "/robots.txt") {
      res.writeHead(404).end("not found");
      return;
    }
    if (url === "/redirect") {
      res.writeHead(302, { Location: "/" }).end();
      return;
    }
    if (url === "/loop") {
      res.writeHead(302, { Location: "/loop" }).end();
      return;
    }
    if (url === "/slow") {
      const t = setTimeout(() => {
        if (!res.destroyed) {
          res.writeHead(200, { "Content-Type": "text/html" }).end(FIXTURE_HTML);
        }
      }, 3000);
      t.unref?.();
      return;
    }
    if (url === "/notfound") {
      res.writeHead(404, { "Content-Type": "text/html" }).end("<html><body>missing</body></html>");
      return;
    }
    if (url === "/error500") {
      res.writeHead(500, { "Content-Type": "text/plain" }).end("boom");
      return;
    }
    if (url === "/binary") {
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(Buffer.from([0x00, 0x01, 0x02, 0xff, 0xfe, 0x41, 0x42, 0x00]));
      return;
    }
    if (url === "/big") {
      const chunk = "<p>lorem ipsum dolor sit amet consectetur adipiscing elit</p>\n";
      const body = `<html><body>${chunk.repeat(130_000)}</body></html>`;
      res.writeHead(200, { "Content-Type": "text/html" }).end(body);
      return;
    }
    if (url === "/echo") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<html><body><pre>${JSON.stringify(req.headers)}</pre></body></html>`);
      return;
    }
    if (url === "/claims") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(`<html><head><title>Claims</title></head><body><p>${CLAIM_SENTENCE}</p><p>${CLAIM_SENTENCE}</p></body></html>`);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(FIXTURE_HTML);
  });
  await new Promise<void>((resolve) => fixtureServer.listen(0, "127.0.0.1", resolve));
  fixtureBase = `http://127.0.0.1:${(fixtureServer.address() as AddressInfo).port}`;

  stubServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      stubHits++;
      const send = (status: number, payload: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(payload));
      };
      const completion = (content: string) =>
        send(200, {
          id: "chatcmpl-torture",
          object: "chat.completion",
          created: 0,
          model: "gpt-4o",
          choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        });
      switch (stubMode) {
        case "ok":
          completion(JSON.stringify({ hello: "world", n: 42 }));
          break;
        case "fenced":
          completion("```json\n{\"a\":1}\n```");
          break;
        case "prose":
          completion('Here is the result you asked for: {"b":2} — done.');
          break;
        case "garbage":
          completion("no json here at all");
          break;
        case "empty":
          completion("");
          break;
        case "flaky500":
          if (stubHits === 1) send(500, { error: { message: "boom", type: "server_error" } });
          else completion(JSON.stringify({ hello: "world", n: 42 }));
          break;
        case "bad400":
          send(400, { error: { message: "bad request", type: "invalid_request_error", code: "bad" } });
          break;
      }
    });
  });
  await new Promise<void>((resolve) => stubServer.listen(0, "127.0.0.1", resolve));
  stubBase = `http://127.0.0.1:${(stubServer.address() as AddressInfo).port}`;

  // Force deterministic config regardless of ambient env: sample mode, no keys.
  free = await createHarness({ config: { stripeSecretKey: null, openaiApiKey: null, aiMode: "sample", freeAccess: true } });
  paid = await createHarness({
    config: { stripeSecretKey: "sk_test_torture_dummy", openaiApiKey: null, aiMode: "sample", freeAccess: false },
  });
  prod = await createHarness({
    config: { stripeSecretKey: null, openaiApiKey: null, aiMode: "sample", freeAccess: true, isProduction: true, nodeEnv: "production" },
  });
});

afterAll(async () => {
  await free?.close();
  await paid?.close();
  await prod?.close();
  fixtureServer?.closeAllConnections?.();
  stubServer?.closeAllConnections?.();
  await Promise.all([
    new Promise<void>((r) => fixtureServer?.close(() => r())),
    new Promise<void>((r) => stubServer?.close(() => r())),
  ]);
});

/* ── helpers ─────────────────────────────────────────────────────────── */

function authCookie(h: TestHarness, uid: number): string {
  return `dd_session=${serializeSession(h.config.sessionSecret, { uid, iat: Date.now() })}`;
}

async function generate(
  h: TestHarness,
  csrf: string,
  body: unknown,
  opts: { cookie?: string; headers?: Record<string, string> } = {},
) {
  const req = h
    .agent()
    .post("/api/generate")
    .set("X-CSRF-Token", csrf)
    .set("Cookie", `dd_csrf=${csrf}${opts.cookie ? `; ${opts.cookie}` : ""}`);
  for (const [k, v] of Object.entries(opts.headers ?? {})) req.set(k, v);
  return req.send(body as never);
}

async function pollStatus(h: TestHarness, sessionId: string, cookie?: string, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let last: Record<string, unknown> | null = null;
  while (Date.now() < deadline) {
    const req = h.agent().get(`/api/research-status/${sessionId}`);
    if (cookie) req.set("Cookie", cookie);
    const res = await req;
    if (res.status === 200) {
      last = res.body.status as Record<string, unknown>;
      if (["completed", "failed", "cancelled"].includes(last.status as string)) return last;
    }
    await sleep(120);
  }
  throw new Error(`Timed out polling ${sessionId}; last=${JSON.stringify(last)}`);
}

async function waitIdempotencyComplete(h: TestHarness, key: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rec = await h.container.storage.getIdempotency("generate", key);
    if (rec?.state === "completed") return rec;
    await sleep(50);
  }
  throw new Error(`Idempotency key ${key} never completed`);
}

/** Drizzle wraps PG errors ("Failed query: ..."); the trigger text lives on .cause. */
async function expectDbReject(promise: Promise<unknown>, pattern: RegExp) {
  let caught: unknown;
  try {
    await promise;
  } catch (e) {
    caught = e;
  }
  expect(caught, "expected the database to reject the write").toBeTruthy();
  const texts: string[] = [];
  let cur: unknown = caught;
  for (let i = 0; i < 6 && cur && typeof cur === "object"; i++) {
    const e = cur as { message?: string; cause?: unknown };
    if (typeof e.message === "string") texts.push(e.message);
    cur = e.cause;
  }
  expect(texts.join(" | ")).toMatch(pattern);
}

function expectCleanError(res: { status: number; body: Record<string, unknown> }, status: number, code?: string) {
  expect(res.status, JSON.stringify(res.body)).toBe(status);
  expect(typeof res.body.error).toBe("string");
  if (code) expect(res.body.code).toBe(code);
  expect(JSON.stringify(res.body)).not.toMatch(/\n\s+at\s+\S+/); // no stack frames
}

/* ── 1. generation storm ─────────────────────────────────────────────── */

describe("torture: concurrent generation storm", () => {
  it("runs 5 distinct reports in parallel without cross-contamination", async () => {
    const csrf = await free.csrfToken();
    const topics = [
      "TortureAlpha quantum widgets",
      "TortureBeta deep sea vents",
      "TortureGamma lunar gardens",
      "TortureDelta textile robots",
      "TortureEpsilon alpine fungi",
    ];
    const responses = await Promise.all(
      topics.map((topic) =>
        generate(free, csrf, { topic, wordCount: 500, includeReferences: true, enableFactVerification: false }),
      ),
    );
    for (const r of responses) expect(r.status, JSON.stringify(r.body)).toBe(202);
    const ids = responses.map((r) => r.body.sessionId as string);
    expect(new Set(ids).size).toBe(5);

    const statuses = await Promise.all(ids.map((id) => pollStatus(free, id)));
    for (const s of statuses) expect(s.status).toBe("completed");

    for (let i = 0; i < topics.length; i++) {
      const res = await free.agent().get(`/api/research-report/${ids[i]}`);
      expect(res.status).toBe(200);
      const report = res.body.content;
      expect(report.sample).toBe(true);
      expect(report.title).toContain(topics[i].split(" ")[0]); // hint wiring: real topic, not "the requested topic"
      expect(report.title).not.toContain("the requested topic");
      expect(report.sections.length).toBeGreaterThanOrEqual(4);
      for (const sec of report.sections) {
        expect(sec.title.length).toBeGreaterThan(0);
        expect(sec.content.length).toBeGreaterThan(50);
      }
      expect(report.word_count).toBeGreaterThan(0);
      for (let j = 0; j < topics.length; j++) {
        if (j !== i) expect(report.title).not.toContain(topics[j].split(" ")[0]);
      }
    }

    const ver = await free.agent().get(`/api/verification-status/${ids[0]}`);
    expect(ver.status).toBe(200);
    expect(ver.body.verification.status).toBe("not_enabled");
  }, 90_000);
});

/* ── 2. Byzantine generation payloads ────────────────────────────────── */

describe("torture: byzantine generate payloads", () => {
  const invalid: Array<[string, unknown]> = [
    ["topic too short", { topic: "ab", wordCount: 500 }],
    ["topic too long", { topic: "x".repeat(301), wordCount: 500 }],
    ["wordCount below min", { topic: "valid topic here", wordCount: 499 }],
    ["wordCount above max", { topic: "valid topic here", wordCount: 10001 }],
    ["wordCount fractional", { topic: "valid topic here", wordCount: 500.5 }],
    ["wordCount as string", { topic: "valid topic here", wordCount: "500" }],
    ["missing topic", { wordCount: 500 }],
    ["missing wordCount", { topic: "valid topic here" }],
    ["additionalRequirements too long", { topic: "valid topic here", wordCount: 500, additionalRequirements: "y".repeat(2001) }],
    ["bad verificationLevel", { topic: "valid topic here", wordCount: 500, verificationLevel: "extreme" }],
    ["bad allowedDomains", { topic: "valid topic here", wordCount: 500, allowedDomains: ["not a domain!!"] }],
    ["topic wrong type", { topic: 42, wordCount: 500 }],
    ["includeReferences wrong type", { topic: "valid topic here", wordCount: 500, includeReferences: "yes" }],
  ];

  it("rejects every invalid shape with 400 validation_failed and a clean envelope", async () => {
    const csrf = await free.csrfToken();
    for (const [name, body] of invalid) {
      const res = await generate(free, csrf, body);
      expectCleanError(res, 400, "validation_failed");
      void name;
    }
  });

  it("accepts boundary-valid payloads (300-char topic, padded topic, unknown keys)", async () => {
    const csrf = await free.csrfToken();
    const cases: unknown[] = [
      { topic: "z".repeat(300), wordCount: 500, enableFactVerification: false },
      { topic: "   padded boundary topic   ", wordCount: 500, enableFactVerification: false },
      { topic: "legacy extra keys topic", wordCount: 500, enableFactVerification: false, legacyJunk: { a: 1 } },
      { topic: "minimum words topic", wordCount: 500, enableFactVerification: false },
      { topic: "maximum words topic", wordCount: 10000, enableFactVerification: false },
    ];
    for (const body of cases) {
      const res = await generate(free, csrf, body);
      expect(res.status, JSON.stringify(res.body)).toBe(202);
      await free.container.engine.cancel(res.body.sessionId);
    }
  });

  it("handles unicode / HTML-bearing topics end to end as JSON", async () => {
    const csrf = await free.csrfToken();
    const topic = 'Torture ☃ <script>alert(1)</script> 主题 "quoted"';
    const res = await generate(free, csrf, { topic, wordCount: 500, includeReferences: false, enableFactVerification: false });
    expect(res.status).toBe(202);
    const status = await pollStatus(free, res.body.sessionId);
    expect(status.status).toBe("completed");
    const reportRes = await free.agent().get(`/api/research-report/${res.body.sessionId}`);
    expect(reportRes.headers["content-type"]).toContain("application/json");
    expect(reportRes.body.content.title).toContain("Torture ☃");
  });

  it("rejects non-object JSON bodies (null, array, string, number) with 400, never 500", async () => {
    const csrf = await free.csrfToken();
    for (const raw of ["null", "[1,2,3]", '"just a string"', "42", "true"]) {
      const res = await free
        .agent()
        .post("/api/generate")
        .set("Cookie", `dd_csrf=${csrf}`)
        .set("X-CSRF-Token", csrf)
        .set("Content-Type", "application/json")
        .send(raw);
      expect(res.status, raw).toBe(400);
      expect(res.headers["content-type"]).toContain("application/json");
    }
  });

  it("transport abuse: malformed JSON → 400 invalid_json, oversized → 413, text/plain → 400", async () => {
    const csrf = await free.csrfToken();
    const malformed = await free
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .set("Content-Type", "application/json")
      .send("{not json at all");
    expectCleanError(malformed, 400, "invalid_json");

    const oversized = await free
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .set("Content-Type", "application/json")
      .send("x".repeat(300_000));
    expectCleanError(oversized, 413, "payload_too_large");

    const textPlain = await free
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .set("Content-Type", "text/plain")
      .send("topic=hello&wordCount=500");
    expect(textPlain.status).toBe(400);
  });

  it("weird session ids and unknown routes get clean envelopes", async () => {
    const longId = await free.agent().get(`/api/research-status/${"a".repeat(200)}`);
    expectCleanError(longId, 400, "bad_request");
    const missing = await free.agent().get("/api/research-status/does-not-exist");
    expectCleanError(missing, 404, "not_found");
    const unknown = await free.agent().get("/api/definitely-not-a-route");
    expectCleanError(unknown, 404, "not_found");
  });
});

/* ── 3. CSRF + session forgery ───────────────────────────────────────── */

describe("torture: CSRF and session forgery", () => {
  const body = { topic: "csrf torture topic", wordCount: 500, enableFactVerification: false };

  it("rejects missing/mismatched CSRF in every combination; accepts case-insensitive header name", async () => {
    const csrf = await free.csrfToken();
    const noToken = await free.agent().post("/api/generate").send(body);
    expectCleanError(noToken, 403, "csrf_failed");

    const cookieOnly = await free.agent().post("/api/generate").set("Cookie", `dd_csrf=${csrf}`).send(body);
    expectCleanError(cookieOnly, 403, "csrf_failed");

    const headerOnly = await free.agent().post("/api/generate").set("X-CSRF-Token", csrf).send(body);
    expectCleanError(headerOnly, 403, "csrf_failed");

    const wrong = await free
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", "a".repeat(48))
      .send(body);
    expectCleanError(wrong, 403, "csrf_failed");

    const upper = await free
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-TOKEN", csrf)
      .send(body);
    expect(upper.status).toBe(202);
    await free.container.engine.cancel(upper.body.sessionId);
  });

  it("degenerate-but-validly-signed session payloads never authenticate or crash", async () => {
    const csrf = await free.csrfToken();
    const sign = (payload: string) => {
      const bodyB64 = Buffer.from(payload).toString("base64url");
      const sig = crypto.createHmac("sha256", free.config.sessionSecret).update(bodyB64).digest("base64url");
      return `${bodyB64}.${sig}`;
    };
    const forged: string[] = [
      sign(JSON.stringify({ uid: 0, iat: Date.now() })),
      sign(JSON.stringify({ uid: -1, iat: Date.now() })),
      sign(JSON.stringify({ uid: "1", iat: Date.now() })),
      sign(JSON.stringify({ uid: 1.5, iat: Date.now() })),
      sign(JSON.stringify({ uid: 1, iat: Date.now() - 31 * 24 * 60 * 60 * 1000 })), // expired
      sign(JSON.stringify({ uid: 1 })), // missing iat
      sign("this is not json"),
      "a.b.c",
      ".",
      `${"x".repeat(500)}.${"y".repeat(500)}`,
    ];
    for (const token of forged) {
      const res = await free.agent().get("/api/reports").set("Cookie", `dd_session=${token}; dd_csrf=${csrf}`);
      expect(res.status).toBe(200);
      expect(res.body.reports).toEqual([]);
    }
  });

  it("survives cookie floods", async () => {
    const junk = Array.from({ length: 25 }, (_, i) => `junk${i}=${"v".repeat(200)}`).join("; ");
    const res = await free.agent().get("/api/config").set("Cookie", junk);
    expect(res.status).toBe(200);
  });
});

/* ── 4. idempotency ──────────────────────────────────────────────────── */

describe("torture: idempotency storms", () => {
  it("replays sequentially, conflicts on different body, rejects short keys, releases after errors", async () => {
    const csrf = await free.csrfToken();
    const key = `torture-${crypto.randomBytes(6).toString("hex")}`;
    const payload = { topic: "idempotent torture topic", wordCount: 500, enableFactVerification: false };

    const r1 = await generate(free, csrf, payload, { headers: { "Idempotency-Key": key } });
    expect(r1.status).toBe(202);
    await waitIdempotencyComplete(free, key);

    const r2 = await generate(free, csrf, payload, { headers: { "Idempotency-Key": key } });
    expect(r2.status).toBe(202);
    expect(r2.body.sessionId).toBe(r1.body.sessionId);
    expect(r2.headers["idempotent-replayed"]).toBe("true");

    const conflict = await generate(free, csrf, { ...payload, topic: "different topic entirely" }, { headers: { "Idempotency-Key": key } });
    expectCleanError(conflict, 409, "idempotency_conflict");

    const short = await generate(free, csrf, payload, { headers: { "Idempotency-Key": "abc" } });
    expectCleanError(short, 400, "invalid_idempotency_key");
    await free.container.engine.cancel(r1.body.sessionId);

    // Errors release the key: invalid body → 400, then corrected body with same key → 202.
    const key2 = `torture-${crypto.randomBytes(6).toString("hex")}`;
    const bad = await generate(free, csrf, { topic: "ab", wordCount: 500 }, { headers: { "Idempotency-Key": key2 } });
    expect(bad.status).toBe(400);
    const fixed = await generate(free, csrf, payload, { headers: { "Idempotency-Key": key2 } });
    expect(fixed.status, JSON.stringify(fixed.body)).toBe(202);
    await free.container.engine.cancel(fixed.body.sessionId);
  });

  it("concurrent duplicates produce exactly one session and no 500s", async () => {
    const csrf = await free.csrfToken();
    const key = `torture-${crypto.randomBytes(6).toString("hex")}`;
    const payload = { topic: "concurrent idempotency topic", wordCount: 500, enableFactVerification: false };
    const results = await Promise.all(
      Array.from({ length: 4 }, () => generate(free, csrf, payload, { headers: { "Idempotency-Key": key } })),
    );
    for (const r of results) expect([202, 409]).toContain(r.status);
    const sessionIds = new Set(results.filter((r) => r.status === 202).map((r) => r.body.sessionId));
    expect(sessionIds.size).toBe(1);
    await free.container.engine.cancel([...sessionIds][0]);
  });
});

/* ── 5. cancellation & shutdown ──────────────────────────────────────── */

describe("torture: cancellation and shutdown", () => {
  class SlowSample extends SampleModelClient {
    override async completeJson<T>(request: ModelRequest): Promise<T> {
      await sleep(250);
      return super.completeJson<T>(request);
    }
  }
  const slowRequest = {
    topic: "Slow cancellation torture topic",
    wordCount: 500,
    includeReferences: false,
    enableFactVerification: false,
  };

  it("cancel mid-run lands in cancelled, is terminal, and cannot resume", async () => {
    const engine = new ResearchEngine({ storage: free.container.storage, model: new SlowSample() });
    const { sessionId } = await engine.start({ request: slowRequest, userId: null });
    await sleep(350); // past outline, inside later stages
    expect(await engine.cancel(sessionId)).toBe(true);
    await engine.waitForRun(sessionId);
    const status = await engine.getStatus(sessionId);
    expect(status?.status).toBe("cancelled");
    expect(await engine.getReport(sessionId)).toBeNull();
    expect(await engine.cancel(sessionId)).toBe(false); // already terminal
    await expect(engine.start({ request: slowRequest, userId: null }, { resumeSessionId: sessionId })).rejects.toThrow(
      /cannot be resumed|already/i,
    );
    expect(await engine.cancel(crypto.randomUUID())).toBe(false);
    await engine.shutdown();
  });

  it("shutdown with an in-flight run resolves and leaves no zombie in_progress row", async () => {
    const engine = new ResearchEngine({ storage: free.container.storage, model: new SlowSample() });
    const { sessionId } = await engine.start({
      request: { ...slowRequest, topic: "Shutdown zombie torture topic" },
      userId: null,
    });
    await sleep(300);
    await engine.shutdown(); // must resolve (bounded race inside), not hang
    await engine.waitForRun(sessionId);
    const status = await engine.getStatus(sessionId);
    expect(status?.status).toBe("cancelled");
  });
});

/* ── 6. DB integrity ─────────────────────────────────────────────────── */

describe("torture: database integrity triggers (real PGlite)", () => {
  it("enforces the session state machine, terminal immutability, and progress clamping", async () => {
    const storage = free.container.storage;
    const id = crypto.randomUUID();
    await storage.createResearchSession({ id, userId: null, topic: "DB torture topic", wordCount: 500 });

    // pending → completed directly is illegal (must pass through in_progress)
    await expectDbReject(storage.updateResearchSession(id, { status: "completed" }), /illegal|terminal/i);

    const inProgress = await storage.updateResearchSession(id, { status: "in_progress", progress: 10 });
    expect(inProgress?.status).toBe("in_progress");

    const clamped = await storage.updateResearchSession(id, { progress: 150 });
    expect(clamped?.progress).toBe(100);

    const done = await storage.updateResearchSession(id, { status: "completed", progress: 100 });
    expect(done?.status).toBe("completed");
    expect(done?.completedAt).toBeTruthy();

    // Terminal rows can never change again — not even progress metadata.
    await expectDbReject(storage.updateResearchSession(id, { status: "in_progress" }), /terminal/i);
    await expectDbReject(storage.updateResearchSession(id, { progressJson: { stage: "outline" } as never }), /terminal/i);
    await expectDbReject(storage.updateResearchSession(id, { status: "failed" }), /terminal/i);
  });

  it("saveReportOnce is idempotent per session; claim/webhook races have exactly one winner", async () => {
    const storage = free.container.storage;
    const owner = await storage.ensureUser("dbtorture@example.com");
    const sessionId = crypto.randomUUID();
    const content = {
      title: "DB torture report",
      executive_summary: "",
      toc: [],
      introduction: "",
      sections: [],
      conclusion: "",
      references: [],
      generated_date: new Date().toISOString(),
    };
    const input = {
      userId: owner.id,
      sessionId,
      title: "DB torture report",
      topic: "DB torture topic",
      wordCount: 0,
      includeReferences: true,
      additionalRequirements: null,
      content,
      verificationEnabled: false,
      verificationLevel: "medium",
      verificationSources: 0,
    };
    const first = await storage.saveReportOnce(input);
    const second = await storage.saveReportOnce(input);
    expect(second.id).toBe(first.id);
    const mine = (await storage.getReportsByUserId(owner.id)).filter((r) => r.sessionId === sessionId);
    expect(mine.length).toBe(1);

    // Idempotency claim race: exactly one winner.
    const raceKey = `race-${crypto.randomBytes(6).toString("hex")}`;
    const claims = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) => storage.claimIdempotency("torture-race", raceKey, `hash-${i}`)),
    );
    const winners = claims.filter((c) => c.status === "fulfilled" && c.value.claimed);
    expect(winners.length).toBe(1);

    // Webhook dedupe race: exactly one true.
    const eventId = `evt_torture_${crypto.randomBytes(6).toString("hex")}`;
    const events = await Promise.allSettled(
      Array.from({ length: 5 }, () => storage.recordWebhookEvent(eventId, "checkout.session.completed")),
    );
    const trues = events.filter((e) => e.status === "fulfilled" && e.value === true);
    expect(trues.length).toBe(1);
  });

  it("payment status is monotonic — a completed payment cannot revert", async () => {
    const storage = free.container.storage;
    const user = await storage.ensureUser("paytorture@example.com");
    const stripeSessionId = `cs_torture_${crypto.randomBytes(6).toString("hex")}`;
    const saved = await storage.savePayment({
      userId: user.id,
      email: user.email,
      provider: "stripe",
      stripeSessionId,
      stripePaymentIntentId: null,
      amount: 1999,
      currency: "usd",
      status: "pending",
    });
    expect(saved.status).toBe("pending");
    const completed = await storage.completePayment(stripeSessionId, "pi_torture_1");
    expect(completed?.status).toBe("completed");
    await expectDbReject(storage.updatePaymentStatus(stripeSessionId, "pending"), /cannot change/i);
  });
});

/* ── 7. paid-mode access control ─────────────────────────────────────── */

describe("torture: paid-mode access control", () => {
  it("gates anonymous/unpaid, isolates owners, and rejects forged sessions", async () => {
    const csrf = await paid.csrfToken();
    const storage = paid.container.storage;
    const alice = await storage.ensureUser("torture-alice@example.com");
    const bob = await storage.ensureUser("torture-bob@example.com");
    const carol = await storage.ensureUser("torture-carol@example.com"); // unpaid
    await storage.markUserAsPaid(alice.id);
    await storage.markUserAsPaid(bob.id);
    const cookieA = authCookie(paid, alice.id);
    const cookieB = authCookie(paid, bob.id);
    const cookieC = authCookie(paid, carol.id);
    const payload = { topic: "paid mode torture topic", wordCount: 500, includeReferences: false, enableFactVerification: false };

    const anon = await generate(paid, csrf, payload);
    expectCleanError(anon, 402, "payment_required");

    const unpaid = await generate(paid, csrf, payload, { cookie: cookieC });
    expectCleanError(unpaid, 402, "payment_required");

    // Forged: Alice's id with a mangled signature.
    const forged = await generate(paid, csrf, payload, { cookie: `${cookieA}x` });
    expect(forged.status).toBe(402);

    const ok = await generate(paid, csrf, payload, { cookie: cookieA });
    expect(ok.status, JSON.stringify(ok.body)).toBe(202);
    const sessionId = ok.body.sessionId as string;
    const status = await pollStatus(paid, sessionId, cookieA);
    expect(status.status).toBe("completed");

    // Bob (paid, but not owner) gets 404 — existence is not leaked.
    for (const path of [`/api/research-status/${sessionId}`, `/api/research-report/${sessionId}`, `/api/verification-status/${sessionId}`]) {
      const res = await paid.agent().get(path).set("Cookie", cookieB);
      expect(res.status, path).toBe(404);
    }
    // Carol (unpaid) is stopped at the access gate.
    const carolStatus = await paid.agent().get(`/api/research-status/${sessionId}`).set("Cookie", cookieC);
    expect(carolStatus.status).toBe(402);

    // Report lists are owner-scoped.
    const listA = await paid.agent().get("/api/reports").set("Cookie", cookieA);
    expect(listA.body.reports.some((r: { sessionId: string }) => r.sessionId === sessionId)).toBe(true);
    const listB = await paid.agent().get("/api/reports").set("Cookie", cookieB);
    expect(listB.body.reports.some((r: { sessionId: string }) => r.sessionId === sessionId)).toBe(false);

    // Scraper sessions are owner-bound too (and status carries userId).
    const sess = await paid
      .agent()
      .post("/api/scraper/sessions")
      .set("Cookie", `dd_csrf=${csrf}; ${cookieA}`)
      .set("X-CSRF-Token", csrf)
      .send({});
    expect(sess.status).toBe(201);
    const scraperId = sess.body.sessionId as string;
    const bobView = await paid.agent().get(`/api/scraper/status/${scraperId}`).set("Cookie", cookieB);
    expect(bobView.status).toBe(404);
    const aliceView = await paid.agent().get(`/api/scraper/status/${scraperId}`).set("Cookie", cookieA);
    expect(aliceView.status).toBe(200);
    expect(aliceView.body.userId).toBe(alice.id);
    expect(aliceView.body.inProgress).toBe(false);
  });
});

/* ── 8. scraper HTTP pipeline ────────────────────────────────────────── */

describe("torture: scraper HTTP pipeline and ordering gates", () => {
  it("runs scrape → transform → pseudocode → render×4 with strict ordering", async () => {
    const csrf = await free.csrfToken();
    const cookie = `dd_csrf=${csrf}`;
    const post = (path: string, body: unknown) =>
      free.agent().post(path).set("Cookie", cookie).set("X-CSRF-Token", csrf).send(body as never);

    const sess = await post("/api/scraper/sessions", {});
    expect(sess.status).toBe(201);
    const sessionId = sess.body.sessionId as string;

    const earlyTransform = await post("/api/scraper/transform", {
      sessionId,
      transformations: [{ type: "filter", target: "text", options: { pattern: "First" }, outputField: "lines" }],
    });
    expectCleanError(earlyTransform, 409, "no_scrape_result");

    const scrapeRes = await post("/api/scraper/scrape", { sessionId, url: `${fixtureBase}/`, config: {} });
    expect(scrapeRes.status, JSON.stringify(scrapeRes.body).slice(0, 300)).toBe(200);
    expect(scrapeRes.body.result.title).toContain("Fixture Page");
    expect(scrapeRes.body.result.text).toContain("First paragraph");
    expect(typeof scrapeRes.body.result.summary).toBe("string");

    const earlyPseudo = await post("/api/scraper/pseudocode", { sessionId, options: { language: "python" } });
    expectCleanError(earlyPseudo, 409, "no_transform_result");

    const transformRes = await post("/api/scraper/transform", {
      sessionId,
      transformations: [{ type: "filter", target: "text", options: { pattern: "First paragraph" }, outputField: "lines" }],
    });
    expect(transformRes.status, JSON.stringify(transformRes.body).slice(0, 300)).toBe(200);
    expect(transformRes.body.results[0].outputField).toBe("lines");
    expect(JSON.stringify(transformRes.body.results)).toContain("First paragraph");

    const pseudoRes = await post("/api/scraper/pseudocode", { sessionId, options: { language: "python" } });
    expect(pseudoRes.status).toBe(200);
    expect(pseudoRes.body.results[0].language).toBe("python");
    expect(pseudoRes.body.results[0].pseudocode.length).toBeGreaterThan(10);

    for (const format of ["text", "html", "markdown", "json"] as const) {
      const renderRes = await post("/api/scraper/render", {
        sessionId,
        options: { transformationId: transformRes.body.jobId, format },
      });
      expect(renderRes.status, format).toBe(200);
      expect(renderRes.body.result.format).toBe(format);
      if (format === "html") expect(renderRes.body.result.renderedContent).toContain("<pre");
      if (format === "markdown") expect(renderRes.body.result.renderedContent).toContain("```");
      if (format === "json") expect(JSON.parse(renderRes.body.result.renderedContent)).toHaveProperty("rendered");
    }

    const badRender = await post("/api/scraper/render", { sessionId, options: { transformationId: "nope", format: "text" } });
    expectCleanError(badRender, 404, "transformation_not_found");

    const statusRes = await free.agent().get(`/api/scraper/status/${sessionId}`);
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.userId).toBe(0); // free-mode synthetic owner
    expect(statusRes.body.inProgress).toBe(false);
    expect(statusRes.body.tasks.total).toBe(7); // scrape+transform+pseudocode+4 renders
    expect(statusRes.body.tasks.completed).toBe(7);

    const resultsRes = await free.agent().get(`/api/scraper/results/${sessionId}?summary=true`);
    expect(resultsRes.status).toBe(200);
    expect(typeof resultsRes.body.summary).toBe("string");
  });

  it("validates strictly and maps upstream failures to 502 upstream_error", async () => {
    const csrf = await free.csrfToken();
    const cookie = `dd_csrf=${csrf}`;
    const post = (path: string, body: unknown) =>
      free.agent().post(path).set("Cookie", cookie).set("X-CSRF-Token", csrf).send(body as never);
    const sess = await post("/api/scraper/sessions", {});
    const sessionId = sess.body.sessionId as string;

    const extraKey = await post("/api/scraper/scrape", { sessionId, url: `${fixtureBase}/`, config: {}, evil: 1 });
    expect(extraKey.status).toBe(400);

    const badUrl = await post("/api/scraper/scrape", { sessionId, url: "not a url", config: {} });
    expect(badUrl.status).toBe(400);

    const badSession = await post("/api/scraper/scrape", { sessionId: "x", url: `${fixtureBase}/`, config: {} });
    expect(badSession.status).toBe(400);

    const unknownSession = await post("/api/scraper/scrape", { sessionId: crypto.randomUUID(), url: `${fixtureBase}/`, config: {} });
    expectCleanError(unknownSession, 404, "session_not_found");

    const upstream404 = await post("/api/scraper/scrape", { sessionId, url: `${fixtureBase}/notfound`, config: {} });
    expectCleanError(upstream404, 502, "upstream_error");

    const t0 = Date.now();
    const slow = await post("/api/scraper/scrape", { sessionId, url: `${fixtureBase}/slow`, config: { timeout: 700 } });
    expectCleanError(slow, 502, "upstream_error");
    expect(Date.now() - t0).toBeLessThan(8000);
  });
});

/* ── 9. legacy queue parity (in-process) ─────────────────────────────── */

describe("torture: legacy scraper queue parity", () => {
  it("queueScraping/Transformation/Pseudocode + processAllTasks matches legacy semantics with no phantom jobs", async () => {
    const svc = free.container.scraper;
    const sid = svc.initSession(7);
    svc.queueScrapingTask(sid, `${fixtureBase}/`, {});
    svc.queueTransformationTask(sid, [
      { type: "filter", target: "text", options: { pattern: "First paragraph" }, outputField: "lines" },
    ]);
    svc.queuePseudocodeTask(sid, { language: "python" });
    await svc.processAllTasks(sid);

    const st = svc.getSessionStatus(sid) as {
      userId: number;
      inProgress: boolean;
      completed: boolean;
      tasks: { total: number; completed: number; failed: number };
      taskList: Array<{ id: string; type: string; status: string }>;
    };
    expect(st.userId).toBe(7);
    expect(st.inProgress).toBe(false);
    expect(st.completed).toBe(true);
    expect(st.tasks).toMatchObject({ total: 3, completed: 3, failed: 0 });

    const prog = svc.getSessionProgress(sid) as { results: Record<string, unknown> };
    expect((prog.results.scrape as { title: string }).title).toContain("Fixture Page");
    expect(Array.isArray(prog.results.transform)).toBe(true);
    expect((prog.results.pseudocode as Array<{ language: string }>)[0].language).toBe("python");

    const transformJob = st.taskList.find((t) => t.type === "transform");
    expect(transformJob).toBeTruthy();
    svc.queueRenderingTask(sid, { transformationId: transformJob!.id, format: "markdown" });
    await svc.processAllTasks(sid);
    const st2 = svc.getSessionStatus(sid) as { tasks: { total: number; completed: number } };
    expect(st2.tasks.total).toBe(4); // regression: no phantom jobs from processAllTasks
    expect(st2.tasks.completed).toBe(4);
    const prog2 = svc.getSessionProgress(sid) as { results: { render: { renderedContent: string } } };
    expect(prog2.results.render.renderedContent).toContain("```");
  });

  it("evicts oldest sessions at capacity and enforces ownership on direct calls", async () => {
    const small = createScraperService({ maxSessions: 3, forceStatic: true, allowPrivateHosts: true });
    try {
      const ids = [1, 2, 3, 4, 5].map((uid) => small.initSession(uid));
      expect(() => small.getSessionStatus(ids[0])).toThrow(ScraperError);
      expect(() => small.getSessionStatus(ids[1])).toThrow(ScraperError);
      expect((small.getSessionStatus(ids[4]) as { userId: number }).userId).toBe(5);
      await expect(small.scrapeNow(ids[4], 999, `${fixtureBase}/`, {})).rejects.toBeInstanceOf(ScraperError);
      await expect(small.scrapeNow(ids[4], 999, `${fixtureBase}/`, {})).rejects.toMatchObject({ status: 404 });
    } finally {
      await small.shutdown();
    }
  });

  it("concurrent scrapeNow on one session settles independently", async () => {
    const svc = free.container.scraper;
    const sid = svc.initSession(9);
    const settled = await Promise.allSettled([
      svc.scrapeNow(sid, 9, `${fixtureBase}/`, {}),
      svc.scrapeNow(sid, 9, `${fixtureBase}/claims`, {}),
      svc.scrapeNow(sid, 9, `${fixtureBase}/redirect`, {}),
      svc.scrapeNow(sid, 9, `${fixtureBase}/notfound`, {}),
    ]);
    const fulfilled = settled.filter((s) => s.status === "fulfilled");
    expect(fulfilled.length).toBe(3);
    const titles = fulfilled.map((f) => (f.status === "fulfilled" ? f.value.result.title : ""));
    expect(titles).toContain("Claims"); // the /claims fixture page
    expect(titles.filter((t) => t.includes("Fixture Page")).length).toBe(2); // root and /redirect
  });
});

/* ── 10. scraper engine hostility ────────────────────────────────────── */

describe("torture: scraper engine vs hostile upstreams", () => {
  const opts = { allowPrivateHosts: true, forceStatic: true };

  it("follows redirects, and rejects loops / 404 / 500 / stalls without hanging", async () => {
    const redirected = await scrape(`${fixtureBase}/redirect`, {}, opts);
    expect(redirected.title).toContain("Fixture Page");

    const t0 = Date.now();
    await expect(scrape(`${fixtureBase}/loop`, {}, opts)).rejects.toThrow();
    expect(Date.now() - t0).toBeLessThan(10_000);

    await expect(scrape(`${fixtureBase}/notfound`, {}, opts)).rejects.toThrow(/HTTP 404/);
    await expect(scrape(`${fixtureBase}/error500`, {}, opts)).rejects.toThrow(/HTTP 500/);

    const t1 = Date.now();
    await expect(scrape(`${fixtureBase}/slow`, { timeout: 700 }, opts)).rejects.toThrow();
    expect(Date.now() - t1).toBeLessThan(6000);
  });

  it("honors custom headers, caps huge bodies, and survives binary payloads", async () => {
    const echo = await scrape(`${fixtureBase}/echo`, { headers: { "x-torture-probe": "present-123" } }, opts);
    expect(`${echo.text} ${echo.html}`).toContain("present-123");

    const big = await scrape(`${fixtureBase}/big`, {}, opts);
    expect(big.html.length).toBeLessThanOrEqual(5 * 1024 * 1024 + 1024);
    expect(big.html).toContain("lorem");

    const binary = await scrape(`${fixtureBase}/binary`, {}, opts);
    expect(typeof binary.text).toBe("string");
  });

  it("strict service (production defaults) refuses loopback targets", async () => {
    const strict = createScraperService({ forceStatic: true });
    try {
      const sid = strict.initSession(1);
      await expect(strict.scrapeNow(sid, 1, `${fixtureBase}/`, {})).rejects.toBeInstanceOf(UnsafeUrlError);
    } finally {
      await strict.shutdown();
    }
  });

  it.skipIf(!process.env.CHROMIUM_PATH)("drives real Chromium: waitForJs + extractElements", async () => {
    const result = await scrape(
      `${fixtureBase}/`,
      { waitForJs: true, extractElements: [{ selector: "h1", name: "heading", type: "text" }] },
      { allowPrivateHosts: true, chromiumPath: process.env.CHROMIUM_PATH },
    );
    expect(result.title).toContain("Fixture Page");
    expect(String(result.extractions.heading)).toContain("Fixture heading");
  });
});

/* ── 11. SSRF encoding zoo ───────────────────────────────────────────── */

describe("torture: SSRF encoding zoo", () => {
  const blocked = [
    "http://2130706433/", // 127.0.0.1 as single decimal int
    "http://0x7f000001/", // hex
    "http://0177.0.0.1/", // octal
    "http://127.1/",
    "http://0.0.0.0/",
    "http://[::]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[0:0:0:0:0:ffff:127.0.0.1]/",
    "http://2852039166/latest/meta-data/", // 169.254.169.254 decimal
    "http://169.254.169.254/",
    "http://metadata.google.internal/",
    "http://instance-data/",
    "https://user:pass@93.184.216.34/",
    "http://example.com@127.0.0.1/",
    "gopher://93.184.216.34/",
    "data:text/html,hi",
    "file:///etc/passwd",
    "ftp://93.184.216.34/",
    "http://10.0.0.5%09@whitelisted.example/", // credentials trickery (rejected either way)
  ];

  it("blocks encoded/obfuscated private targets", async () => {
    for (const url of blocked) {
      await expect(assertSafeUrl(url), url).rejects.toBeInstanceOf(UnsafeUrlError);
    }
  });

  it("allows genuine public IP literals without DNS", async () => {
    await expect(assertSafeUrl("http://93.184.216.34/path")).resolves.toMatchObject({ hostname: "93.184.216.34" });
    await expect(assertSafeUrl("https://8.8.8.8/")).resolves.toMatchObject({ hostname: "8.8.8.8" });
  });
});

/* ── 12. fact verifier ───────────────────────────────────────────────── */

describe("torture: fact verifier against really-fetched pages", () => {
  it("extractClaims finds checkable sentences and ignores benign prose", () => {
    const rich = `${CLAIM_SENTENCE} Unemployment fell to 4.1 percent in June 2024, according to national statistics.`;
    expect(extractClaims(rich, 5).length).toBeGreaterThanOrEqual(2);
    expect(extractClaims("", 5).length).toBe(0);
    expect(extractClaims("The cat sat on the mat and looked at the door.", 5).length).toBeLessThanOrEqual(1);
  });

  it("scoreOverlap is exact-match 1, unrelated ~0, empty 0", () => {
    expect(scoreOverlap(CLAIM_SENTENCE, FIXTURE_HTML)).toBe(1);
    expect(scoreOverlap(CLAIM_SENTENCE, "a cooking recipe with pasta tomato and basil")).toBeLessThan(0.5);
    expect(scoreOverlap("", "anything")).toBe(0);
  });

  it("verifies a claim against a real fetched page; mismatches stay unverified", async () => {
    const run = await verifyClaims(CLAIM_SENTENCE, {
      search: async () => [{ url: `${fixtureBase}/claims`, title: "Claims page" }],
      scrapeOptions: { allowPrivateHosts: true, forceStatic: true },
      maxSourcesPerClaim: 1,
      timeBudgetMs: 20_000,
    });
    expect(run.claims.length).toBeGreaterThanOrEqual(1);
    expect(run.claims[0].status).toBe("verified");
    expect(run.claims[0].sources.length).toBeGreaterThanOrEqual(1);
    expect(run.claims[0].sources[0].url).toBe(`${fixtureBase}/claims`);
    expect(run.verifiedCount).toBeGreaterThanOrEqual(1);
    expect(summarizeRun(run).length).toBeGreaterThan(0);

    const miss = await verifyClaims(
      "Martian scientists confirmed in 12000 BC that the moon is made of green cheese 99 percent of the time, according to orbital telescopes.",
      {
        search: async () => [{ url: `${fixtureBase}/claims`, title: "Claims page" }],
        scrapeOptions: { allowPrivateHosts: true, forceStatic: true },
        maxSourcesPerClaim: 1,
        timeBudgetMs: 20_000,
      },
    );
    expect(miss.claims[0].status).not.toBe("verified");
  });

  it("isolates search failures and empty results (never throws)", async () => {
    const boom = await verifyClaims(CLAIM_SENTENCE, {
      search: async () => {
        throw new Error("search down");
      },
      timeBudgetMs: 5000,
    });
    expect(boom.claims[0].status).toBe("error");
    expect(summarizeRun(boom).length).toBeGreaterThan(0);

    const empty = await verifyClaims(CLAIM_SENTENCE, { search: async () => [], timeBudgetMs: 5000 });
    expect(empty.claims[0].sources.length).toBe(0);
  });

  it("POST /api/verify-text validates input and returns extracted claims", async () => {
    const csrf = await free.csrfToken();
    const ok = await free
      .agent()
      .post("/api/verify-text")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ text: CLAIM_SENTENCE });
    expect(ok.status).toBe(200);
    expect(ok.body.claims.length).toBeGreaterThanOrEqual(1);
    expect(ok.body.verifiedCount).toBe(0); // harness search provider returns no sources

    for (const bad of [{ text: "" }, { text: "   " }, { text: 42 }, { text: "a ".repeat(10_001) }, {}]) {
      const res = await free
        .agent()
        .post("/api/verify-text")
        .set("Cookie", `dd_csrf=${csrf}`)
        .set("X-CSRF-Token", csrf)
        .send(bad as never);
      expect(res.status, JSON.stringify(bad).slice(0, 40)).toBe(400);
    }
  });
});

/* ── 13. model clients ───────────────────────────────────────────────── */

describe("torture: model clients (real SDK vs local stub, sample determinism)", () => {
  it("SampleModelClient is deterministic, topic-aware, and rejects unknown kinds", async () => {
    const client = new SampleModelClient();
    const req: ModelRequest = {
      system: "s",
      user: "u",
      maxTokens: 100,
      kind: "section",
      topic: "Torture Topic",
      targetWords: 800,
      sectionTitle: "Alpha Section",
      sectionTitles: ["Beta Section"],
    };
    const a = await client.completeJson<Record<string, unknown>>(req);
    const b = await client.completeJson<Record<string, unknown>>(req);
    expect(a).toEqual(b);
    const content = String(a.content);
    expect(content).toContain("Torture Topic");
    expect(content).toContain("Alpha Section");
    expect(content).toContain("Beta Section");

    await expect(
      client.completeJson({ system: "s", user: "u", maxTokens: 1, kind: "bogus" } as unknown as ModelRequest),
    ).rejects.toBeInstanceOf(ModelError);
    await expect(
      client.completeJson({ system: "s", user: "u", maxTokens: 1, kind: "bogus" } as unknown as ModelRequest),
    ).rejects.toMatchObject({ retryable: false });

    const outline = await client.completeJson<{ title: string }>({ system: "s", user: "u", maxTokens: 100, kind: "outline" });
    expect(outline.title).toContain("the requested topic"); // graceful default, never a crash
  });

  it("createModelClient refuses live mode without a key", () => {
    expect(() => createModelClient({ aiMode: "live", openaiApiKey: null, openaiModel: "gpt-4o" })).toThrow(/OPENAI_API_KEY/);
    expect(createModelClient({ aiMode: "sample", openaiApiKey: null, openaiModel: "gpt-4o" }).kind).toBe("sample");
  });

  it("OpenAiModelClient parses plain/fenced/prose JSON; retries garbage/empty; never retries 400", async () => {
    const client = new OpenAiModelClient({ apiKey: "sk-test-torture", baseURL: `${stubBase}/v1`, timeoutMs: 10_000 });
    const req: ModelRequest = { system: "s", user: "u", maxTokens: 50, kind: "outline", topic: "T" };

    resetStub("ok");
    await expect(client.completeJson(req)).resolves.toEqual({ hello: "world", n: 42 });
    expect(stubHits).toBe(1);

    resetStub("fenced");
    await expect(client.completeJson(req)).resolves.toEqual({ a: 1 });

    resetStub("prose");
    await expect(client.completeJson(req)).resolves.toEqual({ b: 2 });

    resetStub("garbage");
    await expect(client.completeJson(req)).rejects.toBeInstanceOf(ModelError);
    expect(stubHits).toBe(2); // our retry loop: 2 attempts, SDK does not retry 200s

    resetStub("empty");
    await expect(client.completeJson(req)).rejects.toMatchObject({ retryable: true });
    expect(stubHits).toBe(2);

    resetStub("bad400");
    await expect(client.completeJson(req)).rejects.toMatchObject({ retryable: false });
    expect(stubHits).toBe(1); // non-retryable: exactly one attempt

    resetStub("flaky500");
    await expect(client.completeJson(req)).resolves.toEqual({ hello: "world", n: 42 });
    expect(stubHits).toBeGreaterThanOrEqual(2); // SDK-internal retry recovered
  });
});

/* ── 14. production rate limits ──────────────────────────────────────── */

describe("torture: production rate limits (real limiter, prod config)", () => {
  it("write limiter 429s the 31st scrape in a minute; generate limiter 429s the 6th report", async () => {
    const csrf = await prod.csrfToken();
    const cookie = `dd_csrf=${csrf}`;

    const scrapeStatuses: number[] = [];
    for (let i = 0; i < 31; i++) {
      const res = await prod
        .agent()
        .post("/api/scraper/scrape")
        .set("Cookie", cookie)
        .set("X-CSRF-Token", csrf)
        .send({ sessionId: crypto.randomUUID(), url: `${fixtureBase}/`, config: {} });
      scrapeStatuses.push(res.status);
      if (i === 30) expectCleanError(res, 429, "rate_limited");
    }
    expect(scrapeStatuses.slice(0, 30).every((s) => s === 404)).toBe(true);
    expect(scrapeStatuses[30]).toBe(429);

    const genStatuses: number[] = [];
    const sessionIds: string[] = [];
    for (let i = 0; i < 7; i++) {
      const res = await generate(prod, csrf, {
        topic: `rate limit torture ${i}`,
        wordCount: 500,
        enableFactVerification: false,
      });
      genStatuses.push(res.status);
      if (res.status === 202) sessionIds.push(res.body.sessionId);
      if (res.status === 429) expectCleanError(res, 429, "rate_limited");
    }
    expect(genStatuses).toEqual([202, 202, 202, 202, 202, 429, 429]);
    for (const id of sessionIds) await prod.container.engine.cancel(id);
  });
});

/* ── 15. public surface ──────────────────────────────────────────────── */

describe("torture: public surface sanity", () => {
  it("health/config/keys/checkout-disabled contracts hold", async () => {
    const health = await free.agent().get("/api/health");
    expect(health.status).toBe(200);
    expect(health.body).toMatchObject({ status: "ok", db: true, mode: "sample", payments: "disabled" });
    expect(JSON.stringify(health.body)).not.toMatch(/sk-|secret/i);

    const cfg = await free.agent().get("/api/config");
    expect(cfg.status).toBe(200);
    expect(cfg.body.aiMode).toBe("sample");
    expect(cfg.body.model).toBe("sample-mode");
    expect(cfg.body.paymentsEnabled).toBe(false);
    expect(JSON.stringify(cfg.body.limits)).toContain("10000");

    const keys = await free.agent().get("/api/keys/status");
    expect(keys.status).toBe(200);
    expect(keys.body.configured).toBe(false);

    const csrf = await free.csrfToken();
    const setupValid = await free
      .agent()
      .post("/api/keys/setup")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ openaiApiKey: "sk-whatever" });
    expectCleanError(setupValid, 403, "keys_managed_by_env");

    const setupInvalid = await free
      .agent()
      .post("/api/keys/setup")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ openaiApiKey: "x".repeat(201) });
    expect(setupInvalid.status).toBe(400);

    const setupNoCsrf = await free.agent().post("/api/keys/setup").send({ openaiApiKey: "sk-whatever" });
    expectCleanError(setupNoCsrf, 403, "csrf_failed");

    const checkout = await free
      .agent()
      .post("/api/create-checkout-session")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ email: "buyer@example.com" });
    expectCleanError(checkout, 409, "payments_disabled");

    const checkoutBadEmail = await free
      .agent()
      .post("/api/create-checkout-session")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ email: "not-an-email" });
    expect(checkoutBadEmail.status).toBe(400);
  });
});
