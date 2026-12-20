import { and, eq, sql } from "drizzle-orm";
import {
  users,
  payments,
  reports,
  researchSessions,
  idempotencyKeys,
  webhookEvents,
  type InsertUser,
  type InsertPayment,
  type InsertReport,
  type User,
  type Payment,
  type ReportRow,
  type ResearchSessionRow,
} from "@shared/schema";
import { getDbHandle, type Db } from "./db";
import type { GenerationStatus, ResearchReport, ResearchStatus, VerificationStatus } from "@shared/research";

export interface ResearchSessionUpdate {
  status?: ResearchStatus;
  stage?: string;
  progress?: number;
  progressJson?: GenerationStatus | null;
  reportJson?: ResearchReport | null;
  verificationJson?: VerificationStatus | null;
  error?: string | null;
}

export interface IdempotencyRecord {
  scope: string;
  key: string;
  requestHash: string;
  state: "in_progress" | "completed";
  statusCode: number | null;
  responseJson: unknown;
}

/**
 * Thin data-access layer. Every method takes the Db handle explicitly so tests
 * can run against an isolated in-memory PGlite without global state.
 */
export class Storage {
  constructor(private readonly db: Db) {}

  /* ── users ─────────────────────────────────────────────────────────── */

  async getUser(id: number): Promise<User | undefined> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [row] = await this.db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
    return row;
  }

  /** Idempotent: returns the existing user for an email, or creates one. */
  async ensureUser(email: string): Promise<User> {
    const normalized = email.trim().toLowerCase();
    const existing = await this.getUserByEmail(normalized);
    if (existing) return existing;
    try {
      const [created] = await this.db.insert(users).values({ email: normalized }).returning();
      return created;
    } catch {
      // Concurrent insert raced us — unique index won. Re-read.
      const raced = await this.getUserByEmail(normalized);
      if (raced) return raced;
      throw new Error(`Could not create or load user for ${normalized}`);
    }
  }

  async createUser(user: InsertUser): Promise<User> {
    const [created] = await this.db.insert(users).values(user).returning();
    return created;
  }

  async markUserAsPaid(userId: number): Promise<User | undefined> {
    const [updated] = await this.db
      .update(users)
      .set({ hasPaid: true })
      .where(eq(users.id, userId))
      .returning();
    return updated;
  }

  /**
   * Legacy alias (`IStorage.updateUserPaidStatus`). Unconditionally writes the
   * flag; exposed for schema compatibility only — no HTTP route can reach it
   * with an attacker-controlled value (the legacy /api/reset-purchase and
   * /api/dev-bypass-paywall holes stay removed).
   */
  async updateUserPaidStatus(userId: number, status: boolean): Promise<User | undefined> {
    const [updated] = await this.db
      .update(users)
      .set({ hasPaid: status })
      .where(eq(users.id, userId))
      .returning();
    return updated;
  }

  /* ── payments ──────────────────────────────────────────────────────── */

  async savePayment(payment: InsertPayment): Promise<Payment> {
    const [created] = await this.db.insert(payments).values(payment).returning();
    return created;
  }

  async getPaymentBySessionId(sessionId: string): Promise<Payment | undefined> {
    const [row] = await this.db.select().from(payments).where(eq(payments.stripeSessionId, sessionId)).limit(1);
    return row;
  }

  /**
   * Move a payment to a terminal status exactly once. The database trigger
   * rejects any transition away from a terminal status, so replays are no-ops.
   */
  async completePayment(sessionId: string, paymentIntentId?: string | null): Promise<Payment | undefined> {
    const existing = await this.getPaymentBySessionId(sessionId);
    if (!existing) return undefined;
    if (existing.status === "completed") return existing;
    if (existing.status !== "pending") return existing;
    const next: Partial<Payment> = { status: "completed", completedAt: new Date() };
    if (paymentIntentId) next.stripePaymentIntentId = paymentIntentId;
    const [updated] = await this.db
      .update(payments)
      .set(next as Partial<Payment>)
      .where(and(eq(payments.stripeSessionId, sessionId), eq(payments.status, "pending")))
      .returning();
    return updated ?? existing;
  }

  /**
   * Legacy alias (`IStorage.updatePaymentStatus`). Same monotonic rules as
   * completePayment/failPayment; the database trigger rejects illegal moves.
   */
  async updatePaymentStatus(sessionId: string, status: string, paymentIntentId?: string): Promise<Payment | undefined> {
    if (status === "completed") return this.completePayment(sessionId, paymentIntentId ?? null);
    if (status === "failed") return this.failPayment(sessionId);
    const existing = await this.getPaymentBySessionId(sessionId);
    if (!existing) return undefined;
    const [updated] = await this.db
      .update(payments)
      .set({ status, ...(paymentIntentId ? { stripePaymentIntentId: paymentIntentId } : {}) } as Partial<Payment>)
      .where(eq(payments.stripeSessionId, sessionId))
      .returning();
    return updated ?? existing;
  }

  async failPayment(sessionId: string): Promise<Payment | undefined> {
    const existing = await this.getPaymentBySessionId(sessionId);
    if (!existing || existing.status !== "pending") return existing;
    const [updated] = await this.db
      .update(payments)
      .set({ status: "failed" })
      .where(and(eq(payments.stripeSessionId, sessionId), eq(payments.status, "pending")))
      .returning();
    return updated ?? existing;
  }

  /* ── reports ───────────────────────────────────────────────────────── */

  /**
   * Reports are append-only and unique per session; saving the same session
   * twice returns the original row instead of duplicating or mutating it.
   */
  async saveReportOnce(
    report: Omit<InsertReport, "content" | "sessionId"> & { sessionId?: string | null; content: ResearchReport },
  ): Promise<ReportRow> {
    const sessionId = report.sessionId ?? null;
    if (sessionId) {
      const [existing] = await this.db.select().from(reports).where(eq(reports.sessionId, sessionId)).limit(1);
      if (existing) return existing;
    }
    try {
      const [created] = await this.db.insert(reports).values(report).returning();
      return created;
    } catch {
      if (sessionId) {
        const [raced] = await this.db.select().from(reports).where(eq(reports.sessionId, sessionId)).limit(1);
        if (raced) return raced;
      }
      throw new Error("Failed to save report");
    }
  }

  /**
   * Legacy alias (`IStorage.saveReport`). Append-only; when a session id is
   * given the write is idempotent per session id, matching saveReportOnce.
   */
  async saveReport(
    report: Omit<InsertReport, "content" | "sessionId"> & { sessionId?: string | null; content: ResearchReport },
  ): Promise<ReportRow> {
    if (typeof report.sessionId === "string" && report.sessionId.length > 0) {
      return this.saveReportOnce({ ...report, sessionId: report.sessionId });
    }
    const [created] = await this.db.insert(reports).values(report).returning();
    return created;
  }

  async getReport(id: number): Promise<ReportRow | undefined> {
    const [row] = await this.db.select().from(reports).where(eq(reports.id, id)).limit(1);
    return row;
  }

  async getReportsByUserId(userId: number): Promise<ReportRow[]> {
    return this.db.select().from(reports).where(eq(reports.userId, userId));
  }

  /* ── research sessions ─────────────────────────────────────────────── */

  async createResearchSession(input: {
    id: string;
    userId?: number | null;
    topic: string;
    wordCount: number;
    idempotencyKey?: string | null;
  }): Promise<ResearchSessionRow> {
    const [created] = await this.db
      .insert(researchSessions)
      .values({
        id: input.id,
        userId: input.userId ?? null,
        topic: input.topic,
        wordCount: input.wordCount,
        idempotencyKey: input.idempotencyKey ?? null,
      })
      .returning();
    return created;
  }

  async getResearchSession(id: string): Promise<ResearchSessionRow | undefined> {
    const [row] = await this.db.select().from(researchSessions).where(eq(researchSessions.id, id)).limit(1);
    return row;
  }

  /**
   * Update a session. The database trigger rejects any write to a terminal
   * session, so concurrent completion paths cannot double-transition.
   */
  async updateResearchSession(id: string, update: ResearchSessionUpdate): Promise<ResearchSessionRow | undefined> {
    const values: Record<string, unknown> = { updatedAt: new Date() };
    if (update.status !== undefined) values.status = update.status;
    if (update.stage !== undefined) values.stage = update.stage;
    if (update.progress !== undefined) values.progress = Math.max(0, Math.min(100, Math.round(update.progress)));
    if (update.progressJson !== undefined) values.progressJson = update.progressJson;
    if (update.reportJson !== undefined) values.reportJson = update.reportJson;
    if (update.verificationJson !== undefined) values.verificationJson = update.verificationJson;
    if (update.error !== undefined) values.error = update.error;
    if (update.status === "completed") values.completedAt = new Date();
    const [updated] = await this.db
      .update(researchSessions)
      .set(values)
      .where(eq(researchSessions.id, id))
      .returning();
    return updated;
  }

  /* ── idempotency ───────────────────────────────────────────────────── */

  async getIdempotency(scope: string, key: string): Promise<IdempotencyRecord | undefined> {
    const [row] = await this.db
      .select()
      .from(idempotencyKeys)
      .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)))
      .limit(1);
    if (!row) return undefined;
    return {
      scope: row.scope,
      key: row.key,
      requestHash: row.requestHash,
      state: row.state as "in_progress" | "completed",
      statusCode: row.statusCode,
      responseJson: row.responseJson,
    };
  }

  /**
   * Atomically claim an idempotency key. Returns { claimed: true } only for
   * the first caller; concurrent duplicates get claimed: false.
   */
  async claimIdempotency(scope: string, key: string, requestHash: string): Promise<{ claimed: boolean; record: IdempotencyRecord }> {
    const inserted = await this.db
      .insert(idempotencyKeys)
      .values({ scope, key, requestHash, state: "in_progress" })
      .onConflictDoNothing({ target: [idempotencyKeys.scope, idempotencyKeys.key] })
      .returning();
    if (inserted.length > 0) {
      return {
        claimed: true,
        record: { scope, key, requestHash, state: "in_progress", statusCode: null, responseJson: null },
      };
    }
    const existing = await this.getIdempotency(scope, key);
    if (!existing) throw new Error("Idempotency claim failed unexpectedly");
    return { claimed: false, record: existing };
  }

  async completeIdempotency(scope: string, key: string, statusCode: number, responseJson: unknown): Promise<void> {
    await this.db
      .update(idempotencyKeys)
      .set({ state: "completed", statusCode, responseJson, completedAt: new Date() })
      .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
  }

  async releaseIdempotency(scope: string, key: string): Promise<void> {
    await this.db
      .delete(idempotencyKeys)
      .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key), eq(idempotencyKeys.state, "in_progress")));
  }

  /* ── webhooks ──────────────────────────────────────────────────────── */

  /** Record a webhook event id. Returns true the first time, false on replay. */
  async recordWebhookEvent(eventId: string, type: string): Promise<boolean> {
    const inserted = await this.db
      .insert(webhookEvents)
      .values({ eventId, type })
      .onConflictDoNothing({ target: webhookEvents.eventId })
      .returning();
    return inserted.length > 0;
  }

  /* ── diagnostics ───────────────────────────────────────────────────── */

  async ping(): Promise<boolean> {
    await this.db.execute(sql`select 1`);
    return true;
  }
}

/* ── Legacy compatibility exports ─────────────────────────────────────────────
 * The original module exported `IStorage`, `DatabaseStorage` and a module-level
 * `storage` singleton. Those names are preserved here so imports written
 * against the legacy module path keep resolving. Routes construct a Storage
 * per container (see server/services.ts); `storage` lazily binds to the
 * process-wide Db handle when one exists.
 */
export type IStorage = Storage;
export const DatabaseStorage = Storage;

let legacySingleton: Storage | null = null;
function legacyStorage(): Storage {
  if (!legacySingleton) legacySingleton = new Storage(getDbHandle().db);
  return legacySingleton;
}

/**
 * Legacy singleton (`export const storage = new DatabaseStorage()` in the
 * original module). A Proxy forwards every method call to a Storage bound to
 * the process-wide Db handle, resolved lazily on first use.
 */
export const storage: Storage = new Proxy({} as Storage, {
  get(_target, prop) {
    const instance = legacyStorage() as unknown as Record<PropertyKey, unknown>;
    const value = instance[prop];
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(instance) : value;
  },
});
