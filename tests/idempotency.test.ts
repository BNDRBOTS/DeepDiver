import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createHarness, type TestHarness } from "./helpers/testApp";

let h: TestHarness;
let csrf: string;

beforeAll(async () => {
  h = await createHarness();
  csrf = await h.csrfToken();
});

afterAll(async () => {
  await h.close();
});

function validRequest() {
  return {
    topic: "How do tidal turbines affect coastal ecosystems?",
    wordCount: 800,
    includeReferences: true,
    enableFactVerification: false,
    verificationLevel: "low",
  };
}

describe("POST /api/generate idempotency", () => {
  it("deduplicates identical retries with the same Idempotency-Key", async () => {
    const key = "idem-key-0001-aaaa";
    const first = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .set("Idempotency-Key", key)
      .send(validRequest());
    expect(first.status).toBe(202);
    expect(first.body.sessionId).toBeTruthy();
    expect(first.headers["idempotent-replayed"]).toBeUndefined();

    const second = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .set("Idempotency-Key", key)
      .send(validRequest());
    expect(second.status).toBe(202);
    expect(second.headers["idempotent-replayed"]).toBe("true");
    expect(second.body.sessionId).toBe(first.body.sessionId);

    // Only one session row exists for this key.
    const rows = await h.container.handle.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM research_sessions WHERE idempotency_key = $1",
      [key],
    );
    expect(rows[0]?.count).toBe("1");
  });

  it("rejects reuse of the same key with a different request body (409 idempotency_conflict)", async () => {
    const key = "idem-key-0002-bbbb";
    const first = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .set("Idempotency-Key", key)
      .send(validRequest());
    expect(first.status).toBe(202);

    const changed = { ...validRequest(), topic: "A completely different research topic" };
    const second = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .set("Idempotency-Key", key)
      .send(changed);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("idempotency_conflict");
  });

  it("rejects a too-short Idempotency-Key (400 invalid_idempotency_key)", async () => {
    const res = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .set("Idempotency-Key", "short")
      .send(validRequest());
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("invalid_idempotency_key");
  });

  it("still serves requests without an Idempotency-Key", async () => {
    const res = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ ...validRequest(), topic: "No idempotency key supplied here" });
    expect(res.status).toBe(202);
    expect(res.body.sessionId).toBeTruthy();
  });

  it("releases the key when the handler fails with a 5xx so a retry is possible", async () => {
    // Simulate a handler-level failure by stubbing engine.start once.
    const key = "idem-key-0005-eeee";
    const original = h.container.engine.start.bind(h.container.engine);
    let calls = 0;
    (h.container.engine as unknown as { start: typeof original }).start = async (...args) => {
      calls++;
      if (calls === 1) throw new Error("simulated transient failure");
      return original(...args);
    };
    try {
      const failed = await h
        .agent()
        .post("/api/generate")
        .set("Cookie", `dd_csrf=${csrf}`)
        .set("X-CSRF-Token", csrf)
        .set("Idempotency-Key", key)
        .send({ ...validRequest(), topic: "Transient failure retry topic" });
      expect(failed.status).toBe(500);

      // Allow the async release to flush.
      await new Promise((r) => setTimeout(r, 150));

      const retried = await h
        .agent()
        .post("/api/generate")
        .set("Cookie", `dd_csrf=${csrf}`)
        .set("X-CSRF-Token", csrf)
        .set("Idempotency-Key", key)
        .send({ ...validRequest(), topic: "Transient failure retry topic" });
      expect(retried.status).toBe(202);
      expect(calls).toBe(2);
    } finally {
      (h.container.engine as unknown as { start: typeof original }).start = original;
    }
  });

  it("releases the key after a 400 validation error so the fixed request can reuse it", async () => {
    const key = "idem-key-0006-ffff";
    const bad = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .set("Idempotency-Key", key)
      .send({ topic: "x", wordCount: 10 });
    expect(bad.status).toBe(400);

    await new Promise((r) => setTimeout(r, 150));

    const good = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .set("Idempotency-Key", key)
      .send(validRequest());
    expect(good.status).toBe(202);
    expect(good.headers["idempotent-replayed"]).toBeUndefined();
  });
});
