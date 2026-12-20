import { pgTable, text, serial, integer, boolean, json, timestamp, varchar } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// Users table
export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: text("email").unique(),
  stripeCustomerId: text("stripe_customer_id").unique(),
  hasPaid: boolean("has_paid").notNull().default(false),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertUserSchema = createInsertSchema(users).pick({
  email: true,
  stripeCustomerId: true,
  hasPaid: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

// Payments table
export const payments = pgTable("payments", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => users.id),
  email: text("email"),
  stripeSessionId: text("stripe_session_id").notNull().unique(),
  stripePaymentIntentId: text("stripe_payment_intent_id").unique(),
  amount: integer("amount").notNull(), // In cents
  currency: varchar("currency", { length: 3 }).notNull().default("usd"),
  status: text("status").notNull(), // pending, completed, failed
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertPaymentSchema = createInsertSchema(payments).pick({
  userId: true,
  email: true,
  stripeSessionId: true,
  stripePaymentIntentId: true,
  amount: true,
  currency: true,
  status: true,
});

export type InsertPayment = z.infer<typeof insertPaymentSchema>;
export type Payment = typeof payments.$inferSelect;

// Reports table
export const reports = pgTable("reports", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => users.id),
  title: text("title").notNull(),
  topic: text("topic").notNull(),
  wordCount: integer("word_count").notNull(),
  includeReferences: boolean("include_references").notNull().default(true),
  additionalRequirements: text("additional_requirements"),
  content: json("content").notNull(),
  // Fact verification metadata
  verificationEnabled: boolean("verification_enabled").default(false),
  verificationLevel: text("verification_level"),
  verificationSources: integer("verification_sources").default(0),
  verificationSessionId: text("verification_session_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertReportSchema = createInsertSchema(reports).pick({
  userId: true,
  title: true,
  topic: true,
  wordCount: true,
  includeReferences: true,
  additionalRequirements: true,
  content: true,
  // Include verification fields
  verificationEnabled: true,
  verificationLevel: true,
  verificationSources: true,
  verificationSessionId: true,
});

export type InsertReport = z.infer<typeof insertReportSchema>;
export type Report = typeof reports.$inferSelect;

// Report generation request schema
export const reportRequestSchema = z.object({
  topic: z.string().min(3, 'Research topic must be at least 3 characters'),
  wordCount: z.number().min(500).max(10000),
  additionalRequirements: z.string().optional(),
  includeReferences: z.boolean().default(true),
  // Fact verification options
  enableFactVerification: z.boolean().optional().default(true),
  verificationLevel: z.enum(['low', 'medium', 'high']).optional().default('medium'),
  allowedDomains: z.array(z.string()).optional(),
});

export type ReportRequest = z.infer<typeof reportRequestSchema>;

// Database schemas for scraping modules

// Scraping sessions table
export const scrapingSessions = pgTable("scraping_sessions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id").references(() => users.id),
  sessionId: text("session_id").notNull().unique(),
  status: text("status").notNull().default('pending'),
  config: json("config").notNull(),
  metadata: json("metadata").default({}),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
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
  createdAt: timestamp("created_at").defaultNow().notNull(),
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
export type ScrapingResult = typeof scrapingResults.$inferSelect;

// Data transformations table
export const transformations = pgTable("transformations", {
  id: serial("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => scrapingSessions.sessionId),
  transformationId: text("transformation_id").notNull().unique(),
  transformationType: text("transformation_type").notNull(),
  transformedData: json("transformed_data").notNull(),
  logicChain: json("logic_chain").notNull(),
  metadata: json("metadata").default({}),
  createdAt: timestamp("created_at").defaultNow().notNull(),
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
  createdAt: timestamp("created_at").defaultNow().notNull(),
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
  createdAt: timestamp("created_at").defaultNow().notNull(),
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
