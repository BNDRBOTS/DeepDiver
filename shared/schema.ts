import { pgTable, text, serial, integer, boolean, json, timestamp, varchar, uniqueIndex, index } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";
import type { ResearchReport, GenerationStatus, VerificationStatus } from "./research";

/* ────────────────────────────────────────────────────────────────────────────
 * Tables
 *
 * The first block is the original (legacy) DeepDiver schema, preserved with
 * the same table names, columns and export names. The second block is the
 * additive hardening layer: durable research sessions, persisted idempotency
 * records and webhook deduplication. Column immutability and state-gating
 * rules live in server/migrations.ts as Postgres triggers.
 * ──────────────────────────────────────────────────────────────────────────── */

// Users table (legacy)
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    email: text("email").notNull(),
    stripeCustomerId: text("stripe_customer_id"),
    hasPaid: boolean("has_paid").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    emailIdx: uniqueIndex("users_email_unique").on(t.email),
    stripeCustomerIdx: uniqueIndex("users_stripe_customer_unique").on(t.stripeCustomerId),
  }),
);

export const insertUserSchema = createInsertSchema(users).pick({
  email: true,
  stripeCustomerId: true,
  hasPaid: true,
});
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

// Payments table (legacy, plus provider + completedAt for multi-processor support)
export const payments = pgTable(
  "payments",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").references(() => users.id),
    email: text("email"),
    provider: text("provider").notNull().default("stripe"),
    stripeSessionId: text("stripe_session_id").notNull(),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    amount: integer("amount").notNull(), // In cents
    currency: varchar("currency", { length: 3 }).notNull().default("usd"),
    status: text("status").notNull().default("pending"), // pending, completed, failed
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => ({
    sessionIdx: uniqueIndex("payments_session_unique").on(t.stripeSessionId),
    paymentIntentIdx: uniqueIndex("payments_payment_intent_unique").on(t.stripePaymentIntentId),
    userIdx: index("payments_user_idx").on(t.userId),
  }),
);

export const insertPaymentSchema = createInsertSchema(payments).pick({
  userId: true,
  email: true,
  provider: true,
  stripeSessionId: true,
  stripePaymentIntentId: true,
  amount: true,
  currency: true,
  status: true,
});
export type InsertPayment = z.infer<typeof insertPaymentSchema>;
export type Payment = typeof payments.$inferSelect;

// Reports table (legacy). Append-only is enforced by trigger in migrations.ts.
export const reports = pgTable(
  "reports",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").references(() => users.id),
    // Nullable at the SQL level so pre-existing legacy rows (written without a
    // session id) remain valid; every new write supplies one.
    sessionId: text("session_id"),
    title: text("title").notNull(),
    topic: text("topic").notNull(),
    wordCount: integer("word_count").notNull(),
    includeReferences: boolean("include_references").notNull().default(true),
    additionalRequirements: text("additional_requirements"),
    content: json("content").$type<ResearchReport>().notNull(),
    // Fact verification metadata (legacy columns)
    verificationEnabled: boolean("verification_enabled").default(false),
    verificationLevel: text("verification_level"),
    verificationSources: integer("verification_sources").default(0),
    verificationSessionId: text("verification_session_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => ({
    sessionIdx: uniqueIndex("reports_session_unique").on(t.sessionId),
    userIdx: index("reports_user_idx").on(t.userId),
  }),
);

export const insertReportSchema = createInsertSchema(reports).pick({
  userId: true,
  sessionId: true,
  title: true,
  topic: true,
  wordCount: true,
  includeReferences: true,
  additionalRequirements: true,
  content: true,
  verificationEnabled: true,
  verificationLevel: true,
  verificationSources: true,
  verificationSessionId: true,
});
export type InsertReport = z.infer<typeof insertReportSchema>;
export type Report = typeof reports.$inferSelect;
export type ReportRow = Report;

/* ── Scraper pipeline tables (legacy names and columns) ────────────────────── */

// Scraping sessions table
export const scrapingSessions = pgTable("scraping_sessions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => users.id),
  sessionId: text("session_id").notNull().unique(),
  status: text("status").notNull().default("pending"),
  config: json("config").notNull(),
  metadata: json("metadata").default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

export const insertScrapingSessionSchema = createInsertSchema(scrapingSessions).pick({
  userId: true,
  sessionId: true,
  status: true,
  config: true,
  metadata: true,
});
export type InsertScrapingSession = z.infer<typeof insertScrapingSessionSchema>;
export type ScrapingSession = typeof scrapingSessions.$inferSelect;

// Scraping results table
export const scrapingResults = pgTable("scraping_results", {
  id: serial("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => scrapingSessions.sessionId),
  resultId: text("result_id").notNull().unique(),
  sourceUrl: text("source_url").notNull(),
  textContent: text("text_content"),
  metadata: json("metadata").default({}),
  success: boolean("success").notNull().default(true),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertScrapingResultSchema = createInsertSchema(scrapingResults).pick({
  sessionId: true,
  resultId: true,
  sourceUrl: true,
  textContent: true,
  metadata: true,
  success: true,
  errorMessage: true,
});
export type InsertScrapingResult = z.infer<typeof insertScrapingResultSchema>;
export type ScrapingResultRecord = typeof scrapingResults.$inferSelect;
/** Legacy export name for the scraping_results row type (kept for compatibility). */
export type ScrapingResult = ScrapingResultRecord;

// Data transformations table
export const transformations = pgTable("transformations", {
  id: serial("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => scrapingSessions.sessionId),
  transformationId: text("transformation_id").notNull().unique(),
  transformationType: text("transformation_type").notNull(),
  transformedData: json("transformed_data").notNull(),
  logicChain: json("logic_chain").notNull(),
  metadata: json("metadata").default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertTransformationSchema = createInsertSchema(transformations).pick({
  sessionId: true,
  transformationId: true,
  transformationType: true,
  transformedData: true,
  logicChain: true,
  metadata: true,
});
export type InsertTransformation = z.infer<typeof insertTransformationSchema>;
export type Transformation = typeof transformations.$inferSelect;

// Pseudocode generation table
export const pseudocodes = pgTable("pseudocodes", {
  id: serial("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => scrapingSessions.sessionId),
  pseudocodeId: text("pseudocode_id").notNull().unique(),
  transformationId: text("transformation_id").notNull().references(() => transformations.transformationId),
  code: text("code").notNull(),
  language: text("language").notNull(),
  explanation: text("explanation"),
  metadata: json("metadata").default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertPseudocodeSchema = createInsertSchema(pseudocodes).pick({
  sessionId: true,
  pseudocodeId: true,
  transformationId: true,
  code: true,
  language: true,
  explanation: true,
  metadata: true,
});
export type InsertPseudocode = z.infer<typeof insertPseudocodeSchema>;
export type Pseudocode = typeof pseudocodes.$inferSelect;

// Rendered content table
export const renderings = pgTable("renderings", {
  id: serial("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => scrapingSessions.sessionId),
  renderingId: text("rendering_id").notNull().unique(),
  transformationId: text("transformation_id").notNull().references(() => transformations.transformationId),
  content: text("content").notNull(),
  format: text("format").notNull(),
  templateId: text("template_id"),
  metadata: json("metadata").default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const insertRenderingSchema = createInsertSchema(renderings).pick({
  sessionId: true,
  renderingId: true,
  transformationId: true,
  content: true,
  format: true,
  templateId: true,
  metadata: true,
});
export type InsertRendering = z.infer<typeof insertRenderingSchema>;
export type Rendering = typeof renderings.$inferSelect;

/* ── Hardening layer (additive) ────────────────────────────────────────────── */

/** Durable state machine for one research run. Terminal states are immutable. */
export const researchSessions = pgTable(
  "research_sessions",
  {
    id: text("id").primaryKey(),
    userId: integer("user_id").references(() => users.id),
    topic: text("topic").notNull(),
    wordCount: integer("word_count").notNull(),
    status: text("status").notNull().default("pending"), // pending | in_progress | completed | failed | cancelled
    stage: text("stage").notNull().default("initializing"),
    progress: integer("progress").notNull().default(0),
    progressJson: json("progress_json").$type<GenerationStatus | null>(),
    reportJson: json("report_json").$type<ResearchReport | null>(),
    verificationJson: json("verification_json").$type<VerificationStatus | null>(),
    error: text("error"),
    idempotencyKey: text("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => ({
    userIdx: index("research_sessions_user_idx").on(t.userId),
  }),
);
export type ResearchSessionRow = typeof researchSessions.$inferSelect;

/** Persisted idempotency records: one response per (scope, key). */
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    scope: text("scope").notNull(),
    key: text("key").notNull(),
    requestHash: text("request_hash").notNull(),
    state: text("state").notNull().default("in_progress"), // in_progress | completed
    statusCode: integer("status_code"),
    responseJson: json("response_json"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => ({
    pk: uniqueIndex("idempotency_scope_key_unique").on(t.scope, t.key),
  }),
);

/** Stripe webhook events, deduplicated by event id. */
export const webhookEvents = pgTable("webhook_events", {
  eventId: text("event_id").primaryKey(),
  type: text("type").notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
});

/* ────────────────────────────────────────────────────────────────────────────
 * Request validation schemas
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Legacy contract: topic ≥ 3 chars, wordCount 500–10000, references and fact
 * verification default to true, verification level defaults to "medium".
 * Field names, defaults, bounds (max 10,000 words) and unknown-key tolerance
 * match the legacy schema. Abusive lengths (topic > 300, additional
 * requirements > 2,000, > 10 allowed domains) are rejected; the legacy client
 * never generated those shapes.
 */
export const reportRequestSchema = z
  .object({
    topic: z
      .string()
      .trim()
      .min(3, "Research topic must be at least 3 characters")
      .max(300, "Research topic must be 300 characters or fewer"),
    wordCount: z
      .number({ invalid_type_error: "Word count must be a number" })
      .int("Word count must be a whole number")
      .min(500, "Minimum report length is 500 words")
      .max(10000, "Maximum report length is 10,000 words"),
    additionalRequirements: z.string().trim().max(2000, "Additional requirements must be 2,000 characters or fewer").optional(),
    includeReferences: z.boolean().default(true),
    enableFactVerification: z.boolean().optional().default(true),
    verificationLevel: z.enum(["low", "medium", "high"]).optional().default("medium"),
    allowedDomains: z
      .array(z.string().trim().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/i, "Invalid domain"))
      .max(10)
      .optional(),
  })
  // NOT strict: the legacy server parsed this payload leniently and ignored
  // unknown fields, so legacy clients that send extra keys must not get a 400.
  // Unknown keys are stripped by zod; bounds still apply.
  .strip();
export type ReportRequestInput = z.infer<typeof reportRequestSchema>;
export type ReportRequest = ReportRequestInput;

/**
 * Checkout request. `processor` is accepted for backwards compatibility with
 * the legacy `/api/create-checkout-session` body; only "stripe" is processed.
 */
export const checkoutRequestSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Enter a valid email address").max(254),
    /** Legacy field: only "stripe" is fulfilled; "gumroad" returns 400 processor_unsupported. */
    processor: z.enum(["stripe", "gumroad"]).optional().default("stripe"),
  })
  .strict();
export type CheckoutRequest = z.infer<typeof checkoutRequestSchema>;

/** Legacy POST /api/keys/setup payload. Validated, never persisted (see routes.ts). */
export const keysSetupSchema = z
  .object({
    openaiApiKey: z.string().trim().max(200).optional(),
    lemonSqueezyApiKey: z.string().trim().max(200).optional(),
    lemonSqueezyStoreId: z.string().trim().max(64).optional(),
    lemonSqueezyVariantId: z.string().trim().max(64).optional(),
  })
  .strict();

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
