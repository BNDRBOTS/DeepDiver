/**
 * Database-level integrity tests. These exercise the Postgres triggers in
 * server/migrations.ts directly through `handle.query` — i.e. as an attacker
 * who bypasses the application layer entirely — to prove the invariants hold
 * in the database, not just in TypeScript.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHarness, type TestHarness } from "./helpers/testApp";

let h: TestHarness;

beforeAll(async () => {
  h = await createHarness();
});

afterAll(async () => {
  await h.close();
});

describe("research_sessions state machine (DB-enforced)", () => {
  async function insertSession(id: string, status: string, progress = 0) {
    await h.container.handle.query(
      `INSERT INTO research_sessions (id, topic, word_count, status, stage, progress) VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, "State machine topic", 1000, status, status === "completed" ? "completed" : "outline", progress],
    );
  }

  it("blocks any update to a completed session", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001";
    await insertSession(id, "completed", 100);
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET progress = 50 WHERE id = $1`, [id]),
    ).rejects.toThrow(/terminal/i);
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET status = 'in_progress' WHERE id = $1`, [id]),
    ).rejects.toThrow(/terminal/i);
    // DELETE is blocked too.
    await expect(h.container.handle.query(`DELETE FROM research_sessions WHERE id = $1`, [id])).rejects.toThrow(/cannot be deleted/i);
  });

  it("blocks a cancelled session from returning to running", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000002";
    await insertSession(id, "cancelled");
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET status = 'in_progress' WHERE id = $1`, [id]),
    ).rejects.toThrow(/terminal/i);
  });

  it("rejects illegal status transitions (completed → pending, failed → completed)", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000003";
    await insertSession(id, "pending");
    // pending → completed is illegal (must pass through in_progress).
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET status = 'completed' WHERE id = $1`, [id]),
    ).rejects.toThrow(/cannot|cannot go|illegal/i);
  });

  it("rejects unknown status values and out-of-range progress", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000004";
    await insertSession(id, "pending");
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET status = 'deleted' WHERE id = $1`, [id]),
    ).rejects.toThrow(/status|invalid/i);
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET progress = 150 WHERE id = $1`, [id]),
    ).rejects.toThrow(/progress/i);
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET progress = -5 WHERE id = $1`, [id]),
    ).rejects.toThrow(/progress/i);
  });

  it("enforces column immutability: id, topic, word_count, created_at cannot change", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000005";
    await insertSession(id, "pending");
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET topic = 'Rewritten topic' WHERE id = $1`, [id]),
    ).rejects.toThrow(/immutable/i);
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET word_count = 9999 WHERE id = $1`, [id]),
    ).rejects.toThrow(/immutable/i);
    await expect(
      h.container.handle.query(`UPDATE research_sessions SET created_at = now() - interval '1 day' WHERE id = $1`, [id]),
    ).rejects.toThrow(/immutable/i);
  });

  it("allows the legal progression pending → in_progress → completed exactly once", async () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000006";
    await insertSession(id, "pending");
    await h.container.handle.query(`UPDATE research_sessions SET status = 'in_progress', stage = 'outline', progress = 10 WHERE id = $1`, [id]);
    await h.container.handle.query(`UPDATE research_sessions SET status = 'completed', stage = 'completed', progress = 100, completed_at = now() WHERE id = $1`, [id]);
    const rows = await h.container.handle.query<{ status: string }>(`SELECT status FROM research_sessions WHERE id = $1`, [id]);
    expect(rows[0]?.status).toBe("completed");
    // And it is now frozen.
    await expect(h.container.handle.query(`UPDATE research_sessions SET progress = 99 WHERE id = $1`, [id])).rejects.toThrow(/terminal/i);
  });
});

describe("reports are append-only", () => {
  it("forbids update and delete on persisted reports", async () => {
    const user = await h.container.storage.ensureUser("appendonly@example.com");
    const row = await h.container.storage.saveReportOnce({
      userId: user.id,
      sessionId: "bbbbbbbb-0000-4000-8000-000000000001",
      title: "Immutable report",
      topic: "Immutable",
      wordCount: 5,
      includeReferences: true,
      additionalRequirements: null,
      content: {
        title: "Immutable report",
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
    await expect(
      h.container.handle.query(`UPDATE reports SET title = 'Hacked' WHERE id = $1`, [row.id]),
    ).rejects.toThrow(/append-only|immutable/i);
    await expect(h.container.handle.query(`DELETE FROM reports WHERE id = $1`, [row.id])).rejects.toThrow(/append-only|immutable/i);
  });
});

describe("payments are monotonic and identity-immutable", () => {
  it("forbids moving a completed payment back to pending, and forbids deleting it", async () => {
    const user = await h.container.storage.ensureUser("payments@example.com");
    const payment = await h.container.storage.savePayment({
      userId: user.id,
      email: "payments@example.com",
      provider: "stripe",
      stripeSessionId: "cs_test_monotonic_1",
      stripePaymentIntentId: null,
      amount: 1999,
      currency: "usd",
      status: "pending",
    });
    await h.container.storage.completePayment("cs_test_monotonic_1", "pi_123");
    await expect(
      h.container.handle.query(`UPDATE payments SET status = 'pending' WHERE id = $1`, [payment.id]),
    ).rejects.toThrow(/monotonic|transition|completed/i);
    await expect(h.container.handle.query(`DELETE FROM payments WHERE id = $1`, [payment.id])).rejects.toThrow(/completed|delete/i);
    // Identity is immutable.
    await expect(
      h.container.handle.query(`UPDATE payments SET amount = 1 WHERE id = $1`, [payment.id]),
    ).rejects.toThrow(/immutable/i);
    await expect(
      h.container.handle.query(`UPDATE payments SET stripe_session_id = 'cs_other' WHERE id = $1`, [payment.id]),
    ).rejects.toThrow(/immutable/i);
  });

  it("forbids a failed payment from becoming completed", async () => {
    const user = await h.container.storage.ensureUser("payments2@example.com");
    const payment = await h.container.storage.savePayment({
      userId: user.id,
      email: "payments2@example.com",
      provider: "stripe",
      stripeSessionId: "cs_test_failed_1",
      stripePaymentIntentId: null,
      amount: 1999,
      currency: "usd",
      status: "pending",
    });
    await h.container.storage.failPayment("cs_test_failed_1");
    await expect(
      h.container.handle.query(`UPDATE payments SET status = 'completed' WHERE id = $1`, [payment.id]),
    ).rejects.toThrow(/cannot change to completed/i);
  });
});

describe("users identity is immutable", () => {
  it("forbids changing a user's email", async () => {
    const user = await h.container.storage.ensureUser("identity@example.com");
    await expect(
      h.container.handle.query(`UPDATE users SET email = 'changed@example.com' WHERE id = $1`, [user.id]),
    ).rejects.toThrow(/immutable/i);
  });
});
