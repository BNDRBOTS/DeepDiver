/**
 * WebScraper Types - Type definitions for the scraper module
 * 
 * This module defines the core types used throughout the scraper functionality,
 * ensuring consistent interfaces and type safety.
 */

// Scraping configuration options
export interface ScraperConfig {
  // Whether to wait for JavaScript execution (default: true)
  waitForJs?: boolean;
  
  // Timeout in milliseconds (default: 30000 - 30 seconds)
  timeout?: number;
  
  // Selector to wait for before considering page loaded (optional)
  waitForSelector?: string;
  
  // Custom user agent string (optional)
  userAgent?: string;
  
  // Whether to capture screenshots (default: false)
  captureScreenshot?: boolean;
  
  // Elements to extract specifically (optional)
  extractElements?: {
    // CSS selector for the element
    selector: string;
    
    // Name/identifier for this extraction
    name: string;
    
    // What to extract: 'text', 'html', 'attribute', or 'exists'
    type: 'text' | 'html' | 'attribute' | 'exists';
    
    // If type is 'attribute', which attribute to extract
    attribute?: string;
  }[];
  
  // Whether to extract metadata (default: true)
  extractMetadata?: boolean;
  
  // Headers to include in the request (optional)
  headers?: Record<string, string>;
}

// Results from a scraping operation
export interface ScrapingResult {
  // The URL that was scraped
  url: string;
  
  // Full HTML content of the page
  html: string;
  
  // Plain text content of the page
  text: string;
  
  // Page title
  title: string;
  
  // Extracted metadata
  metadata: {
    // Open Graph metadata
    og: Record<string, string>;
    
    // Meta tags
    meta: Record<string, string>;
    
    // Page links
    links: { url: string; text: string; isInternal: boolean }[];
    
    // Page images
    images: { url: string; alt: string; width?: number; height?: number }[];
  };
  
  // Results from specific element extractions
  extractions: Record<string, string | boolean | null>;
  
  // Base64-encoded screenshot if requested
  screenshot?: string;
  
  // Timestamps
  timestamps: {
    // When the scraping started
    start: number;
    
    // When the scraping completed
    end: number;
    
    // Total duration in milliseconds
    duration: number;
  };
  
  // Error information if an error occurred
  error?: {
    message: string;
    code?: string;
    stack?: string;
  };
}

// Safe default/fallback for scraping results when errors occur
export const DEFAULT_SCRAPING_RESULT: ScrapingResult = {
  url: '',
  html: '',
  text: '',
  title: '',
  metadata: {
    og: {},
    meta: {},
    links: [],
    images: []
  },
  extractions: {},
  timestamps: {
    start: 0,
    end: 0,
    duration: 0
  }
};

// Default configuration for the scraper
export const DEFAULT_SCRAPER_CONFIG: ScraperConfig = {
  waitForJs: true,
  timeout: 30000,
  extractMetadata: true,
  captureScreenshot: false
};

// Types for transformation operations on scraped content
export interface TransformationOperation {
  // Type of transformation to apply
  type: 'filter' | 'extract' | 'replace' | 'split' | 'join' | 'map';
  
  // Target field to apply the transformation to
  target: 'html' | 'text' | 'metadata' | 'extractions' | string;
  
  // Specific transformation options (varies by type)
  options: any;
  
  // Name to assign to the transformation result
  outputField: string;
}

// Result of a transformation operation
export interface TransformationResult {
  // Original scraped data that was transformed
  sourceUrl: string;
  
  // Transformed data
  transformedData: any;
  
  // Type of transformation that was applied
  transformationType: string;
  
  // Name of the transformation output
  outputField: string;
  
  // Timestamps
  timestamps: {
    start: number;
    end: number;
    duration: number;
  };
  
  // Error information if an error occurred
  error?: {
    message: string;
    code?: string;
    stack?: string;
  };
}

// Default/fallback for transformation results when errors occur
export const DEFAULT_TRANSFORMATION_RESULT: TransformationResult = {
  sourceUrl: '',
  transformedData: null,
  transformationType: '',
  outputField: '',
  timestamps: {
    start: 0,
    end: 0,
    duration: 0
  }
};