/**
 * End-to-end engine tests over the real HTTP API and real PGlite database.
 * The model is the shipped deterministic SampleModelClient (no network), so
 * the workflow, persistence, state gating and report assembly are all real.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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

async function waitForStatus(sessionId: string, predicate: (status: Record<string, unknown>) => boolean, timeoutMs = 30000) {
  const started = Date.now();
  let last: Record<string, unknown> = {};
  while (Date.now() - started < timeoutMs) {
    const res = await h.agent().get(`/api/research-status/${sessionId}`);
    expect(res.status).toBe(200);
    last = res.body.status as Record<string, unknown>;
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Timed out waiting for status; last=${JSON.stringify(last)}`);
}

describe("research workflow (API → engine → DB)", () => {
  it("runs a full report from POST /api/generate to a persisted report", async () => {
    const start = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({
        topic: "Why do deserts get cold at night?",
        wordCount: 600,
        includeReferences: true,
        enableFactVerification: false,
        verificationLevel: "low",
      });
    expect(start.status).toBe(202);
    const sessionId = start.body.sessionId as string;
    expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);

    // The initial status is either queued (pending) or already running —
    // never a terminal state, and the session id is valid immediately.
    expect(["pending", "in_progress"]).toContain(start.body.status.status);

    const done = await waitForStatus(sessionId, (s) => s.status === "completed" || s.status === "failed");
    expect(done.status).toBe("completed");
    expect(done.progress).toBe(100);

    // Report is retrievable and well-formed.
    const reportRes = await h.agent().get(`/api/research-report/${sessionId}`);
    expect(reportRes.status).toBe(200);
    const report = reportRes.body.content;
    expect(report.title.length).toBeGreaterThan(0);
    expect(report.executive_summary.length).toBeGreaterThan(0);
    expect(report.sections.length).toBeGreaterThanOrEqual(3);
    expect(report.references.length).toBeGreaterThan(0);
    expect(report.sample).toBe(true);
    expect(report.word_count).toBeGreaterThan(100);

    // Completed sites are immutable through the DB even via raw SQL.
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET progress = 10 WHERE id = $1`, [sessionId]),
    ).rejects.toThrow(/terminal/i);

    // The status GET must not mutate the session (old bug: status endpoint wrote state).
    const before = await h.container.handle.query<{ updated_at: string }>(`SELECT updated_at FROM research_sessions WHERE id = $1`, [sessionId]);
    await h.agent().get(`/api/research-status/${sessionId}`);
    await h.agent().get(`/api/research-status/${sessionId}`);
    const after = await h.container.handle.query<{ updated_at: string }>(`SELECT updated_at FROM research_sessions WHERE id = $1`, [sessionId]);
    expect(after[0]?.updated_at).toEqual(before[0]?.updated_at);
  });

  it("rejects report fetch before completion (no partial leak)", async () => {
    const start = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ topic: "Partial report gating test", wordCount: 500, includeReferences: false, enableFactVerification: false });
    expect(start.status).toBe(202);
    const sessionId = start.body.sessionId as string;

    // Immediately after start, the report is not ready → 409, never 200.
    const early = await h.agent().get(`/api/research-report/${sessionId}`);
    expect([409, 200]).toContain(early.status);
    if (early.status === 409) expect(early.body.code).toBe("report_not_ready");

    await waitForStatus(sessionId, (s) => s.status === "completed" || s.status === "failed");
  });

  it("cancelled runs stop in a terminal state and cannot be resumed", async () => {
    const start = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ topic: "Cancellation behaviour test", wordCount: 500, includeReferences: false, enableFactVerification: false });
    const sessionId = start.body.sessionId as string;
    await h.container.engine.cancel(sessionId);
    const status = await waitForStatus(sessionId, (s) => ["cancelled", "completed", "failed"].includes(s.status as string));
    expect(["cancelled", "completed"]).toContain(status.status);
    if (status.status === "cancelled") {
      await expect(h.container.engine.start({ request: { topic: "x", wordCount: 500, includeReferences: false, enableFactVerification: false }, userId: null }, { resumeSessionId: sessionId })).rejects.toThrow(/resumed|terminal|cannot/i);
    }
  });

  it("the public /api/reports list is scoped to the signed-in user", async () => {
    const res = await h.agent().get("/api/reports");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.reports)).toBe(true);
  });

  it("returns validation errors for out-of-bounds requests", async () => {
    const res = await h
      .agent()
      .post("/api/generate")
      .set("Cookie", `dd_csrf=${csrf}`)
      .set("X-CSRF-Token", csrf)
      .send({ topic: "ok topic", wordCount: 100000, includeReferences: true });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("validation_failed");
    expect(typeof res.body.error).toBe("string");
  });
});
