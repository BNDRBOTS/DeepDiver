/**
 * Scraper API validation schemas.
 * Every scraper request is validated before it touches the network.
 *
 * Legacy names preserved: initScraperSessionSchema, scraperConfigSchema,
 * scrapeRequestSchema, transformationOperationSchema, transformRequestSchema,
 * pseudocodeRequestSchema, renderRequestSchema, sessionStatusRequestSchema,
 * sessionResultsRequestSchema, plus the Request type aliases.
 */
import { z } from "zod";

/** Schema for initializing a scraper session. */
export const initScraperSessionSchema = z
  .object({
    /** Legacy field accepted for compatibility; ignored — ownership comes from the session cookie. */
    userId: z.string().optional().nullable(),
  })
  .strict()
  .optional()
  .default({});

/** Schema for scraper configuration. */
export const scraperConfigSchema = z
  .object({
    waitForJs: z.boolean().optional(),
    timeout: z.number().int().positive().max(60_000).optional(),
    waitForSelector: z.string().max(200).optional(),
    userAgent: z.string().max(300).optional(),
    captureScreenshot: z.boolean().optional(),
    extractElements: z
      .array(
        z.object({
          selector: z.string().min(1).max(300),
          name: z.string().min(1).max(100),
          type: z.enum(["text", "html", "attribute", "exists"]),
          attribute: z.string().max(100).optional(),
        }),
      )
      .max(20)
      .optional(),
    extractMetadata: z.boolean().optional(),
    /** Legacy option: custom request headers (validated for size only). */
    headers: z.record(z.string().max(200)).refine((h) => Object.keys(h).length <= 20, "At most 20 headers").optional(),
  })
  .strict();

/** Schema for scraping request. */
export const scrapeRequestSchema = z
  .object({
    sessionId: z.string().uuid(),
    url: z.string().url().max(2048),
    config: scraperConfigSchema.optional().default({}),
  })
  .strict();

/** Schema for transformation operation. */
export const transformationOperationSchema = z
  .object({
    type: z.enum(["filter", "extract", "replace", "split", "join", "map"]),
    target: z.string().min(1).max(100),
    // Legacy schema accepted any JSON value here; anything that is not a plain
    // object (null, omitted, array) normalises to {} so callers always get a map.
    options: z
      .unknown()
      .optional()
      .transform((v): Record<string, unknown> =>
        v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {},
      ),
    outputField: z.string().min(1).max(100),
  })
  .strict();

/** Schema for transformation request. */
export const transformRequestSchema = z
  .object({
    sessionId: z.string().uuid(),
    transformations: z.array(transformationOperationSchema).min(1).max(20),
  })
  .strict();

/** Schema for pseudocode generation request. */
export const pseudocodeRequestSchema = z
  .object({
    sessionId: z.string().uuid(),
    options: z
      .object({
        language: z.enum(["javascript", "python", "java", "generic"]).optional(),
        includeComments: z.boolean().optional(),
        style: z.enum(["functional", "imperative", "object-oriented"]).optional(),
        includeErrorHandling: z.boolean().optional(),
        /** Legacy option: custom options (not interpreted). */
        custom: z.record(z.any()).optional(),
      })
      .strict()
      .optional()
      .default({}),
  })
  .strict();

/** Schema for rendering request. */
export const renderRequestSchema = z
  .object({
    sessionId: z.string().uuid(),
    options: z
      .object({
        transformationId: z.string().min(1).max(120),
        format: z.enum(["html", "markdown", "text", "json"]).optional(),
        includeOriginalData: z.boolean().optional(),
      })
      .strict(),
  })
  .strict();

/** Schema for session status request. */
export const sessionStatusRequestSchema = z.object({
  sessionId: z.string().uuid(),
});

/** Schema for session results request. */
export const sessionResultsRequestSchema = z.object({
  sessionId: z.string().uuid(),
  summary: z
    .enum(["true", "false"])
    .optional()
    .transform((val) => val === "true"),
  summaryFormat: z.enum(["text", "json"]).optional(),
  summaryLength: z
    .string()
    .optional()
    .transform((val) => {
      if (!val) return 200;
      return Number.parseInt(val, 10) || 200;
    }),
});

// Type definitions based on schemas
export type InitScraperSessionRequest = z.infer<typeof initScraperSessionSchema>;
export type ScraperConfigInput = z.infer<typeof scraperConfigSchema>;
export type ScraperConfig = ScraperConfigInput;
export type ScrapeRequest = z.infer<typeof scrapeRequestSchema>;
export type TransformationOperationInput = z.infer<typeof transformationOperationSchema>;
export type TransformationOperation = TransformationOperationInput;
export type TransformRequest = z.infer<typeof transformRequestSchema>;
export type PseudocodeRequest = z.infer<typeof pseudocodeRequestSchema>;
export type RenderRequest = z.infer<typeof renderRequestSchema>;
export type SessionStatusRequest = z.infer<typeof sessionStatusRequestSchema>;
export type SessionResultsRequest = z.infer<typeof sessionResultsRequestSchema>;
