import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createHarness, cookieFrom, type TestHarness } from "./helpers/testApp";

let h: TestHarness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

/** Helper: POST with a fresh CSRF token. */
async function postWithCsrf(path: string, body: unknown, cookie?: string) {
  const csrf = await h.csrfToken();
  const cookieParts = [`dd_csrf=${csrf}`];
  if (cookie) cookieParts.push(cookie);
  return request(h.container.app)
    .post(path)
    .set("Cookie", cookieParts.join("; "))
    .set("X-CSRF-Token", csrf)
    .send(body as object);
}

describe("ownership / IDOR protection", () => {
  it("does not allow one user to read another user's research session", async () => {
    // Create a session directly in the DB owned by user A.
    const userA = await h.container.storage.ensureUser("alice@example.com");
    const userB = await h.container.storage.ensureUser("bob@example.com");
    expect(userA.id).not.toBe(userB.id);

    const sessionId = "11111111-1111-4111-8111-111111111111";
    await h.container.handle.query(
      `INSERT INTO research_sessions (id, user_id, topic, word_count, status, stage, progress)
       VALUES ($1, $2, $3, $4, 'completed', 'completed', 100)`,
      [sessionId, userA.id, "Alice's private research", 1000],
    );

    // No session at all → 404 (not 200).
    const anon = await h.agent().get(`/api/research-status/${sessionId}`);
    expect(anon.status).toBe(404);

    // As user B → 404, never data.
    const csrf = await h.csrfToken();
    // Sign in B via a checkout-like path isn't available (no Stripe), so we
    // use the session serializer to mint a legitimate cookie for B and verify
    // the ownership check directly.
    const { serializeSession } = await import("../server/auth");
    const tokenB = serializeSession(h.config.sessionSecret, { uid: userB.id, iat: Date.now() });
    const asB = await h
      .agent()
      .get(`/api/research-status/${sessionId}`)
      .set("Cookie", `dd_session=${tokenB}; dd_csrf=${csrf}`);
    expect(asB.status).toBe(404);

    // As user A → 200.
    const tokenA = serializeSession(h.config.sessionSecret, { uid: userA.id, iat: Date.now() });
    const asA = await h
      .agent()
      .get(`/api/research-status/${sessionId}`)
      .set("Cookie", `dd_session=${tokenA}; dd_csrf=${csrf}`);
    expect(asA.status).toBe(200);
    expect(asA.body.status.status).toBe("completed");
  });

  it("refuses scraper operations on sessions owned by another user", async () => {
    const userA = await h.container.storage.ensureUser("scraper-a@example.com");
    const userB = await h.container.storage.ensureUser("scraper-b@example.com");
    const scraperSessionId = h.container.scraper.initSession(userA.id);

    const { serializeSession } = await import("../server/auth");
    const tokenB = serializeSession(h.config.sessionSecret, { uid: userB.id, iat: Date.now() });
    const res = await postWithCsrf(
      "/api/scraper/scrape",
      { sessionId: scraperSessionId, url: "http://example.com/" },
      `dd_session=${tokenB}`,
    );
    expect(res.status).toBe(404);
    expect(res.body.code).toBe("session_not_found");
  });

  it("does not trust a userId supplied in the request body", async () => {
    const userA = await h.container.storage.ensureUser("body-a@example.com");
    const userB = await h.container.storage.ensureUser("body-b@example.com");
    const { serializeSession } = await import("../server/auth");
    const tokenA = serializeSession(h.config.sessionSecret, { uid: userA.id, iat: Date.now() });
    const res = await postWithCsrf(
      "/api/scraper/sessions",
      { userId: userB.id },
      `dd_session=${tokenA}`,
    );
    // The extra field is rejected by strict validation or ignored; either way
    // the session is owned by A, not B.
    expect([201, 400]).toContain(res.status);
    if (res.status === 201) {
      const sessionId = res.body.sessionId as string;
      const tokenB = serializeSession(h.config.sessionSecret, { uid: userB.id, iat: Date.now() });
      const statusRes = await h.agent().get(`/api/scraper/status/${sessionId}`).set("Cookie", `dd_session=${tokenB}`);
      expect(statusRes.status).toBe(404);
    }
  });

  it("reports can only be fetched by their owner", async () => {
    const owner = await h.container.storage.ensureUser("report-owner@example.com");
    const row = await h.container.storage.saveReportOnce({
      userId: owner.id,
      sessionId: "22222222-2222-4222-8222-222222222222",
      title: "Owned report",
      topic: "Ownership",
      wordCount: 10,
      includeReferences: true,
      additionalRequirements: null,
      content: {
        title: "Owned report",
        executive_summary: "x",
        toc: [],
        introduction: "x",
        sections: [],
        conclusion: "x",
        references: [],
        generated_date: new Date().toISOString(),
      },
      verificationEnabled: false,
      verificationLevel: null,
      verificationSources: 0,
    });

    const anon = await h.agent().get(`/api/reports/${row.id}`);
    expect(anon.status).toBe(404);

    const { serializeSession } = await import("../server/auth");
    const other = await h.container.storage.ensureUser("report-other@example.com");
    const tokenOther = serializeSession(h.config.sessionSecret, { uid: other.id, iat: Date.now() });
    const asOther = await h.agent().get(`/api/reports/${row.id}`).set("Cookie", `dd_session=${tokenOther}`);
    expect(asOther.status).toBe(404);

    const tokenOwner = serializeSession(h.config.sessionSecret, { uid: owner.id, iat: Date.now() });
    const asOwner = await h.agent().get(`/api/reports/${row.id}`).set("Cookie", `dd_session=${tokenOwner}`);
    expect(asOwner.status).toBe(200);
    expect(asOwner.body.report.title).toBe("Owned report");
  });

  it("rejects malformed session cookie payloads (algorithm confusion / invalid base64)", async () => {
    const res = await h.agent().get("/api/purchase-status").set("Cookie", "dd_session=notbase64.%%%; dd_csrf=" + "a".repeat(48));
    expect(res.status).toBe(200);
    expect(res.body.purchased).toBe(false);
  });
});

describe("session sign/verify roundtrip", () => {
  it("validates signature, TTL, and payload types", async () => {
    const { serializeSession, parseSession } = await import("../server/auth");
    const secret = h.config.sessionSecret;
    const valid = serializeSession(secret, { uid: 7, iat: Date.now() });
    expect(parseSession(secret, valid)).toEqual({ uid: 7, iat: expect.any(Number) });

    // Wrong secret
    expect(parseSession("0".repeat(64), valid)).toBeNull();
    // Expired
    const old = serializeSession(secret, { uid: 7, iat: Date.now() - 31 * 24 * 60 * 60 * 1000 });
    expect(parseSession(secret, old)).toBeNull();
    // Bad uid type
    const badUid = serializeSession(secret, { uid: "1" as unknown as number, iat: Date.now() });
    expect(parseSession(secret, badUid)).toBeNull();
    // Garbage
    expect(parseSession(secret, "a.b.c")).toBeNull();
    expect(parseSession(secret, undefined)).toBeNull();
  });
});

// Keep import used (cookieFrom is exercised implicitly by cookie-based tests).
void cookieFrom;
