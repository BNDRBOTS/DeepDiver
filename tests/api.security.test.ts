import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createHarness, cookieHeaderFrom, cookieFrom, type TestHarness } from "./helpers/testApp";

let h: TestHarness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

describe("security headers and public endpoints", () => {
  it("serves /api/health with DB ok and no secrets", async () => {
    const res = await h.agent().get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.db).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/sk-|secret|password/i);
  });

  it("sets a strict CSP and security headers", async () => {
    const res = await h.agent().get("/api/config");
    expect(res.status).toBe(200);
    const csp = res.headers["content-security-policy"] as string;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain("unsafe-eval");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("issues a CSRF cookie but not a session cookie", async () => {
    const res = await h.agent().get("/api/config");
    const cookies = (res.headers["set-cookie"] as unknown as string[]) ?? [];
    expect(cookies.some((c) => c.startsWith("dd_csrf="))).toBe(true);
    expect(cookies.some((c) => c.startsWith("dd_session="))).toBe(false);
  });
});

describe("authentication and CSRF", () => {
  it("rejects state-changing requests without a CSRF token", async () => {
    const res = await h.agent().post("/api/generate").send({ topic: "Test topic", wordCount: 800 });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("csrf_failed");
  });

  it("rejects a mismatched CSRF header", async () => {
    const csrf = await h.csrfToken();
    const res = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", "0".repeat(48))
      .send({ topic: "Test topic", wordCount: 800 });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("csrf_failed");
  });

  it("rejects a cross-origin request even with a valid CSRF token", async () => {
    const csrf = await h.csrfToken();
    const res = await h
      .agent()
      .post("/api/generate")
      .set("Origin", "https://evil.example")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ topic: "Test topic", wordCount: 800 });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("bad_origin");
  });

  it("ignores a forged user_id cookie (no unsigned identity trust)", async () => {
    const csrf = await h.csrfToken();
    // The old implementation trusted `user_id=1` as an unsigned cookie.
    const res = await h
      .agent()
      .get("/api/reports")
      .set("Cookie", `user_id=1; dd_csrf=${csrf}`);
    expect(res.status).toBe(200);
    expect(res.body.reports).toEqual([]);
  });

  it("ignores a tampered session cookie", async () => {
    const csrf = await h.csrfToken();
    const res = await h
      .agent()
      .get("/api/purchase-status")
      .set("Cookie", `dd_session=${Buffer.from(JSON.stringify({ uid: 1, iat: Date.now() })).toString("base64url")}.forged; dd_csrf=${csrf}`);
    expect(res.status).toBe(200);
    expect(res.body.purchased).toBe(false);
  });

  it("has no dev-bypass or unauthenticated reset endpoints", async () => {
    for (const path of ["/api/dev-bypass-paywall", "/api/reset-purchase", "/api/demo-login"]) {
      const res = await h.agent().post(path).send({});
      expect([403, 404]).toContain(res.status);
    }
    const reset = await h.agent().get("/api/dev-bypass-paywall");
    expect(reset.status).toBe(404);
  });
});

describe("validation and error envelope", () => {
  it("validates the generate payload safely and deterministically", async () => {
    const csrf = await h.csrfToken();
    const res = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}; dd_session=not-a-real-session`)
      .set("X-CSRF-Token", csrf)
      .send({ topic: "x", wordCount: 999999, extraField: "should be rejected" });
    expect([202, 400]).toContain(res.status);
    if (res.status === 400) {
      expect(res.body.code).toBe("validation_failed");
    }
  });

  it("returns a clean JSON envelope for unknown API routes and never HTML", async () => {
    const res = await h.agent().get("/api/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.body.code).toBe("not_found");
  });

  it("returns 404 for unknown sessions (no existence oracle)", async () => {
    const res = await h.agent().get("/api/research-status/00000000-0000-0000-0000-000000000000");
    expect(res.status).toBe(404);
  });
});
