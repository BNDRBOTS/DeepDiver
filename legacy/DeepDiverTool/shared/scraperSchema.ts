/**
 * Scraper API Validation Schemas
 * 
 * This module defines the validation schemas for scraper API requests and responses
 * to ensure consistent data format and validation across the application.
 */

import { z } from "zod";

// Schema for initializing a scraper session
export const initScraperSessionSchema = z.object({
  userId: z.string().optional().nullable()
});

// Schema for scraper configuration
export const scraperConfigSchema = z.object({
  waitForJs: z.boolean().optional(),
  timeout: z.number().positive().optional(),
  waitForSelector: z.string().optional(),
  userAgent: z.string().optional(),
  captureScreenshot: z.boolean().optional(),
  extractElements: z.array(
    z.object({
      selector: z.string(),
      name: z.string(),
      type: z.enum(["text", "html", "attribute", "exists"]),
      attribute: z.string().optional()
    })
  ).optional(),
  extractMetadata: z.boolean().optional(),
  headers: z.record(z.string()).optional()
});

// Schema for scraping request
export const scrapeRequestSchema = z.object({
  sessionId: z.string().uuid(),
  url: z.string().url(),
  config: scraperConfigSchema.optional().default({})
});

// Schema for transformation operation
export const transformationOperationSchema = z.object({
  type: z.enum(["filter", "extract", "replace", "split", "join", "map"]),
  target: z.string(),
  options: z.any(),
  outputField: z.string()
});

// Schema for transformation request
export const transformRequestSchema = z.object({
  sessionId: z.string().uuid(),
  transformations: z.array(transformationOperationSchema)
});

// Schema for pseudocode generation request
export const pseudocodeRequestSchema = z.object({
  sessionId: z.string().uuid(),
  options: z.object({
    language: z.enum(["javascript", "python", "java", "generic"]).optional(),
    includeComments: z.boolean().optional(),
    style: z.enum(["functional", "imperative", "object-oriented"]).optional(),
    includeErrorHandling: z.boolean().optional(),
    custom: z.record(z.any()).optional()
  }).optional().default({})
});

// Schema for rendering request
export const renderRequestSchema = z.object({
  sessionId: z.string().uuid(),
  options: z.object({
    transformationId: z.string(),
    format: z.enum(["html", "markdown", "text", "json"]).optional(),
    includeOriginalData: z.boolean().optional()
  })
});

// Schema for session status request
export const sessionStatusRequestSchema = z.object({
  sessionId: z.string().uuid()
});

// Schema for session results request
export const sessionResultsRequestSchema = z.object({
  sessionId: z.string().uuid(),
  summary: z.enum(["true", "false"]).optional().transform(val => val === "true"),
  summaryFormat: z.enum(["text", "json"]).optional(),
  summaryLength: z.string().optional().transform(val => {
    if (!val) return 200;
    return parseInt(val) || 200;
  })
});

// Type definitions based on schemas
export type InitScraperSessionRequest = z.infer<typeof initScraperSessionSchema>;
export type ScraperConfig = z.infer<typeof scraperConfigSchema>;
export type ScrapeRequest = z.infer<typeof scrapeRequestSchema>;
export type TransformationOperation = z.infer<typeof transformationOperationSchema>;
export type TransformRequest = z.infer<typeof transformRequestSchema>;
export type PseudocodeRequest = z.infer<typeof pseudocodeRequestSchema>;
export type RenderRequest = z.infer<typeof renderRequestSchema>;
export type SessionStatusRequest = z.infer<typeof sessionStatusRequestSchema>;
export type SessionResultsRequest = z.infer<typeof sessionResultsRequestSchema>;