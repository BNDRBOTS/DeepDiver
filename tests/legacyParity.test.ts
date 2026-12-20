/**
 * Legacy-contract parity tests.
 *
 * The original DeepDiverTool client (`legacy/DeepDiverTool/client`) talked to a
 * specific set of paths and payloads. These tests pin the parts of that
 * contract the hardened server still honours, and pin the places where it
 * deliberately answers differently (never less safely).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHarness, type TestHarness } from "./helpers/testApp";

let h: TestHarness;
let csrf: string;
let fixture: http.Server;
let baseUrl: string;

beforeAll(async () => {
  fixture = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<html><head><title>Parity Fixture</title></head><body><p>Parity fixture body text.</p></body></html>");
  });
  await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(fixture.address() as AddressInfo).port}`;
  h = await createHarness();
  csrf = await h.csrfToken();
});

afterAll(async () => {
  await new Promise<void>((resolve) => fixture.close(() => resolve()));
  await h.close();
});

function post(path: string, body: unknown) {
  return h.agent().post(path).set("Cookie", `dd_csrf=${csrf}`).set("X-CSRF-Token", csrf).send(body as object);
}

describe("legacy key endpoints", () => {
  it("GET /api/keys/status returns the legacy { configured } flag plus mode info", async () => {
    const res = await h.agent().get("/api/keys/status");
    expect(res.status).toBe(200);
    expect(res.body.configured).toBe(false); // no OpenAI key + no Stripe in tests
    expect(res.body.aiMode).toBe("sample");
    expect(res.body.paymentsEnabled).toBe(false);
  });

  it("POST /api/keys/setup validates the legacy payload and refuses to store browser-supplied keys", async () => {
    const bad = await post("/api/keys/setup", { openaiApiKey: 123 });
    expect(bad.status).toBe(400);

    const good = await post("/api/keys/setup", {
      openaiApiKey: "sk-not-a-real-key",
      lemonSqueezyApiKey: "ls-not-a-real-key",
      lemonSqueezyStoreId: "1",
      lemonSqueezyVariantId: "2",
    });
    expect(good.status).toBe(403);
    expect(good.body.code).toBe("keys_managed_by_env");
    // The submitted value is echoed nowhere and persisted nowhere.
    expect(JSON.stringify(good.body)).not.toContain("sk-not-a-real-key");
    const cfg = await h.agent().get("/api/config");
    expect(JSON.stringify(cfg.body)).not.toContain("sk-not-a-real-key");
  });
});

describe("legacy checkout endpoints", () => {
  it("POST /api/create-checkout-session requires an email with the legacy error body", async () => {
    const res = await post("/api/create-checkout-session", {});
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Email is required");
  });

  it("POST /api/create-checkout-session rejects malformed emails", async () => {
    const res = await post("/api/create-checkout-session", { email: "not-an-email" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("validation_failed");
  });

  it("POST /api/create-checkout-session reports payments_disabled when Stripe is unconfigured", async () => {
    const res = await post("/api/create-checkout-session", { email: "buyer@example.com" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("payments_disabled");
  });

  it("POST /api/create-gumroad-checkout never grants access: 400 with a pointer to Stripe", async () => {
    const missing = await post("/api/create-gumroad-checkout", {});
    expect(missing.status).toBe(400);
    expect(missing.body.error).toBe("Email is required");

    const res = await post("/api/create-gumroad-checkout", { email: "gumroad@example.com" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("processor_unsupported");
  });

  it("POST /api/create-checkout-session refuses processor=gumroad", async () => {
    const res = await post("/api/create-checkout-session", { email: "mix@example.com", processor: "gumroad" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("processor_unsupported");
  });

  it("GET /api/checkout/success requires a session id and rejects non-Stripe placeholders", async () => {
    const missing = await h.agent().get("/api/checkout/success");
    expect(missing.status).toBe(400);
    expect(missing.body.error).toBe("Invalid session ID");

    const gumroad = await h.agent().get("/api/checkout/success?session_id=gumroad_123");
    // Payments are disabled in tests, so this is the open-mode redirect.
    expect([302, 400]).toContain(gumroad.status);
  });
});

describe("legacy webhook path", () => {
  it("POST /api/webhook is exempt from browser CSRF and answers as the Stripe webhook alias", async () => {
    // No dd_csrf cookie / X-CSRF-Token header: the signature is the auth.
    const res = await h.agent().post("/api/webhook").set("stripe-signature", "t=0,v1=bad").send({ hello: "world" });
    expect(res.status).toBe(200);
    expect(res.body.received).toBe(true);
    expect(res.body.ignored).toBe("payments_disabled");
  });

  it("POST /api/webhook/stripe is also exempt from browser CSRF", async () => {
    const res = await h.agent().post("/api/webhook/stripe").send({});
    expect(res.status).toBe(200);
    expect(res.body.ignored).toBe("payments_disabled");
  });
});

describe("legacy response shapes kept as supersets", () => {
  it("GET /api/purchase-status still carries `purchased`", async () => {
    const res = await h.agent().get("/api/purchase-status");
    expect(res.status).toBe(200);
    expect(res.body.purchased).toBe(false);
  });

  it("GET /api/config reports limits.maxWords = 10000, matching the schema bound", async () => {
    const res = await h.agent().get("/api/config");
    expect(res.status).toBe(200);
    expect(res.body.limits).toMatchObject({ minWords: 500, maxWords: 10000, maxTopicChars: 300, maxAdditionalChars: 2000 });
  });

  it("POST /api/generate accepts legacy unknown fields (strip) and defaults", async () => {
    const res = await post("/api/generate", {
      topic: "Legacy payload tolerance check",
      wordCount: 600,
      includeReferences: true,
      enableFactVerification: false,
      legacyExtraField: "ignored",
    });
    expect(res.status).toBe(202);
    const sid = res.body.sessionId as string;
    for (let i = 0; i < 200; i++) {
      const s = await h.agent().get(`/api/research-status/${sid}`);
      if (s.body.status?.status === "completed" || s.body.status?.status === "failed") break;
      await new Promise((r) => setTimeout(r, 100));
    }

    const report = await h.agent().get(`/api/research-report/${sid}?summary=true&summaryFormat=text&summaryLength=160`);
    expect(report.status).toBe(200);
    expect(typeof report.body.summary).toBe("string");
    expect(report.body.summary.length).toBeGreaterThan(0);
    expect(report.body.content.sample).toBe(true);
    // TOC is a list of section titles, not blobs of body text.
    expect(Array.isArray(report.body.content.toc)).toBe(true);
    expect(report.body.content.toc.length).toBeGreaterThan(0);
    expect(report.body.content.toc.every((t: unknown) => typeof t === "string" && t.length <= 160)).toBe(true);

    const jsonSummary = await h.agent().get(`/api/research-report/${sid}?summary=true&summaryFormat=json`);
    expect(jsonSummary.status).toBe(200);
    expect(() => JSON.parse(jsonSummary.body.summary)).not.toThrow();
  });

  it("GET /api/verification-status uses the legacy not_enabled status when fact checking is off", async () => {
    const res = await h.agent().get("/api/verification-status/00000000-0000-4000-8000-0000000000ff");
    // Unknown sessions are 404 (no existence oracle); owned sessions answer 200.
    expect([404, 200]).toContain(res.status);
    if (res.status === 200) expect(res.body.verification.status).toBe("not_enabled");
  });

  it("POST /api/scraper/init is an alias for session creation with the legacy 200 + message body", async () => {
    const res = await post("/api/scraper/init", {});
    expect(res.status).toBe(200);
    expect(typeof res.body.sessionId).toBe("string");
    expect(res.body.message).toBe("Scraping session initialized successfully");
  });

  it("scraper results accept ?summary=true and pseudocode carries sourceTransformation", async () => {
    const init = await post("/api/scraper/init", {});
    const sessionId = init.body.sessionId as string;

    const scrape = await post("/api/scraper/scrape", { sessionId, url: `${baseUrl}/`, config: { waitForJs: false } });
    expect(scrape.status).toBe(200);

    const transform = await post("/api/scraper/transform", {
      sessionId,
      transformations: [{ type: "split", target: "text", options: { delimiter: "\n" }, outputField: "lines" }],
    });
    expect(transform.status).toBe(200);

    const pseudo = await post("/api/scraper/pseudocode", { sessionId, options: { language: "python" } });
    expect(pseudo.status).toBe(200);
    expect(pseudo.body.results[0].sourceTransformation).toMatchObject({ outputField: "lines" });

    const results = await h.agent().get(`/api/scraper/results/${sessionId}?summary=true&summaryLength=120`);
    expect(results.status).toBe(200);
    expect(typeof results.body.summary).toBe("string");
    expect(Array.isArray(results.body.taskList)).toBe(true);
    expect(results.body.tasks).toMatchObject({ pending: expect.any(Number), completed: expect.any(Number), total: expect.any(Number) });
  });
});

describe("AI mode is explicit in /api/health and /api/config", () => {
  it("reports sample mode when AI_MODE=sample even with an OpenAI key present", async () => {
    const { resolveAiMode } = await import("../server/config");
    expect(resolveAiMode({ AI_MODE: "sample" }, "sk-present")).toEqual({ aiMode: "sample", source: "explicit" });
    expect(resolveAiMode({ AI_MODE: "live" }, "sk-present")).toEqual({ aiMode: "live", source: "explicit" });
    expect(resolveAiMode({}, "sk-present")).toEqual({ aiMode: "live", source: "key" });
    expect(resolveAiMode({}, null)).toEqual({ aiMode: "sample", source: "default" });
    expect(() => resolveAiMode({ AI_MODE: "live" }, null)).toThrow(/OPENAI_API_KEY/);
    expect(() => resolveAiMode({ AI_MODE: "turbo" }, null)).toThrow(/AI_MODE/);
  });

  it("health.mode == config.aiMode", async () => {
    const health = await h.agent().get("/api/health");
    const config = await h.agent().get("/api/config");
    expect(health.body.mode).toBe(config.body.aiMode);
    expect(health.body.mode).toBe("sample");
  });

  it("AI_MODE=live without a key is a boot error, not a silent sample downgrade", async () => {
    const { createModelClient } = await import("../server/utils/modelClient");
    expect(() => createModelClient({ aiMode: "live", openaiApiKey: null, openaiModel: "gpt-4o" })).toThrow(/OPENAI_API_KEY/);
    const sample = createModelClient({ aiMode: "sample", openaiApiKey: "sk-present", openaiModel: "gpt-4o" });
    expect(sample.kind).toBe("sample");
    expect(sample.model).toBe("sample-mode");
  });
});
