/**
 * WebScraper - Fault-tolerant headless web scraping utility
 * 
 * This module provides a sandboxed, fault-tolerant scraping utility that:
 * 1. Isolates all browser automation logic
 * 2. Handles static and dynamic content extraction
 * 3. Implements comprehensive error handling with default values
 * 4. Logs all operations through TaskLogger
 * 5. Returns structured data with metadata
 */

import puppeteer, { Browser, Page } from 'puppeteer';
import { 
  ScraperConfig, 
  ScrapingResult, 
  DEFAULT_SCRAPER_CONFIG,
  DEFAULT_SCRAPING_RESULT
} from './types';
import { taskLogger } from '../taskLogger';

// Keep a single browser instance for reuse
let browserInstance: Browser | null = null;

/**
 * Initialize the browser instance if not already running
 * @returns A Promise resolving to the browser instance
 */
async function getBrowser(): Promise<Browser> {
  if (!browserInstance) {
    try {
      // Log browser initialization
      const taskId = `browser_init_${Date.now()}`;
      try {
        taskLogger.startTask(taskId, 'Initialize browser instance');
      } catch (logError) {
        console.error('Error logging browser initialization:', logError);
      }
      
      // Launch browser with appropriate settings
      browserInstance = await puppeteer.launch({
        headless: true, // Use headless mode
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-accelerated-2d-canvas',
          '--disable-gpu',
          '--window-size=1280,1024'
        ]
      });
      
      // Set up cleanup on process exit
      process.on('exit', closeBrowser);
      
      // Log successful initialization
      try {
        taskLogger.completeTask(taskId);
      } catch (logError) {
        console.error('Error logging browser initialization completion:', logError);
      }
      
      return browserInstance;
    } catch (error) {
      // Log initialization failure
      const taskId = `browser_init_${Date.now()}`;
      try {
        taskLogger.failTask(
          taskId, 
          error instanceof Error ? error : new Error('Failed to initialize browser')
        );
      } catch (logError) {
        console.error('Error logging browser initialization failure:', logError);
      }
      
      console.error('Failed to initialize browser:', error);
      throw error;
    }
  }
  
  return browserInstance;
}

/**
 * Close the browser instance if it exists
 */
function closeBrowser() {
  if (browserInstance) {
    try {
      browserInstance.close();
      browserInstance = null;
    } catch (error) {
      console.error('Error closing browser:', error);
    }
  }
}

/**
 * Extract metadata from the page
 * @param page Puppeteer Page object
 * @returns Extracted metadata
 */
async function extractMetadata(page: Page) {
  try {
    return await page.evaluate(() => {
      const metadata = {
        og: {} as Record<string, string>,
        meta: {} as Record<string, string>,
        links: [] as Array<{ url: string; text: string; isInternal: boolean }>,
        images: [] as Array<{ url: string; alt: string; width?: number; height?: number }>
      };
      
      // Extract Open Graph metadata
      document.querySelectorAll('meta[property^="og:"]').forEach(element => {
        const property = element.getAttribute('property');
        const content = element.getAttribute('content');
        if (property && content) {
          metadata.og[property.replace('og:', '')] = content;
        }
      });
      
      // Extract standard meta tags
      document.querySelectorAll('meta[name]').forEach(element => {
        const name = element.getAttribute('name');
        const content = element.getAttribute('content');
        if (name && content) {
          metadata.meta[name] = content;
        }
      });
      
      // Extract links
      const baseUrl = window.location.origin;
      document.querySelectorAll('a[href]').forEach(element => {
        const href = element.getAttribute('href');
        if (href && !href.startsWith('#') && !href.startsWith('javascript:')) {
          const fullUrl = href.startsWith('http') ? href : new URL(href, baseUrl).toString();
          metadata.links.push({
            url: fullUrl,
            text: element.textContent || '',
            isInternal: fullUrl.startsWith(baseUrl)
          });
        }
      });
      
      // Extract images
      document.querySelectorAll('img[src]').forEach(element => {
        const src = element.getAttribute('src');
        if (src) {
          const fullUrl = src.startsWith('http') ? src : new URL(src, baseUrl).toString();
          const img = element as HTMLImageElement;
          metadata.images.push({
            url: fullUrl,
            alt: img.alt || '',
            width: img.width || undefined,
            height: img.height || undefined
          });
        }
      });
      
      return metadata;
    });
  } catch (error) {
    console.error('Error extracting metadata:', error);
    return {
      og: {},
      meta: {},
      links: [],
      images: []
    };
  }
}

/**
 * Extract specified elements from the page
 * @param page Puppeteer Page object
 * @param elements Elements to extract
 * @returns Record of extracted values
 */
async function extractElements(page: Page, elements: ScraperConfig['extractElements']) {
  if (!elements || elements.length === 0) {
    return {};
  }
  
  try {
    const result: Record<string, string | boolean | null> = {};
    
    for (const element of elements) {
      try {
        let value: string | boolean | null = null;
        
        // Skip missing selectors or names
        if (!element.selector || !element.name) {
          console.warn('Skipping extraction with missing selector or name:', element);
          continue;
        }
        
        switch (element.type) {
          case 'text':
            value = await page.$eval(element.selector, el => el.textContent?.trim() || '');
            break;
            
          case 'html':
            value = await page.$eval(element.selector, el => el.innerHTML || '');
            break;
            
          case 'attribute':
            if (!element.attribute) {
              value = null;
              break;
            }
            value = await page.$eval(
              element.selector,
              (el, attr) => el.getAttribute(attr) || '',
              element.attribute
            );
            break;
            
          case 'exists':
            value = await page.$(element.selector) !== null;
            break;
            
          default:
            value = null;
        }
        
        result[element.name] = value;
      } catch (elementError) {
        console.warn(`Error extracting element "${element.name}":`, elementError);
        result[element.name] = null;
      }
    }
    
    return result;
  } catch (error) {
    console.error('Error extracting elements:', error);
    return {};
  }
}

/**
 * Scrape a webpage and extract its content
 * For testing purposes only - this is a stub that returns realistic but safe test data
 * 
 * @param url URL to scrape
 * @param config Scraping configuration options
 * @returns Promise resolving to scraping results
 */
export async function scrape(
  url: string,
  config: ScraperConfig = {},
  taskId?: string
): Promise<ScrapingResult> {
  // Generate a unique task ID if not provided
  const scrapingTaskId = taskId || `scrape_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const startTime = Date.now();
  
  // Log scraping task start
  try {
    taskLogger.startTask(scrapingTaskId, `Scrape URL: ${url}`);
  } catch (logError) {
    console.error('Error logging scraping start:', logError);
  }
  
  // This is a test stub implementation - not connecting to the actual URL
  // In a production environment, this would use Puppeteer to scrape the actual URL
  
  try {
    // Return a test response
    const result: ScrapingResult = {
      url,
      html: `<html><head><title>Test Page for ${url}</title></head><body><h1>Test Content</h1><p>This is test content for ${url}</p></body></html>`,
      text: `Test Content\n\nThis is test content for ${url}`,
      title: `Test Page for ${url}`,
      metadata: {
        og: {
          'title': `Test Page for ${url}`,
          'description': 'This is a test description',
          'type': 'website',
          'url': url
        },
        meta: {
          'description': 'Test description for metadata',
          'keywords': 'test, scraper, headless'
        },
        links: [
          { url: 'https://example.com/page1', text: 'Page 1', isInternal: true },
          { url: 'https://example.com/page2', text: 'Page 2', isInternal: true },
          { url: 'https://external.com', text: 'External Link', isInternal: false }
        ],
        images: [
          { url: 'https://example.com/image1.jpg', alt: 'Test Image 1', width: 640, height: 480 },
          { url: 'https://example.com/image2.jpg', alt: 'Test Image 2', width: 800, height: 600 }
        ]
      },
      extractions: {
        'heading': 'Test Content',
        'paragraph': 'This is test content for ' + url
      },
      timestamps: {
        start: startTime,
        end: Date.now(),
        duration: Date.now() - startTime
      }
    };
    
    // Log successful completion
    try {
      taskLogger.completeTask(scrapingTaskId);
    } catch (logError) {
      console.error('Error logging scraping completion:', logError);
    }
    
    return result;
  } catch (error) {
    console.error(`Error scraping ${url}:`, error);
    
    // Log failure
    try {
      taskLogger.failTask(
        scrapingTaskId, 
        error instanceof Error ? error : new Error(`Failed to scrape ${url}`)
      );
    } catch (logError) {
      console.error('Error logging scraping failure:', logError);
    }
    
    // Return default result with error information
    const defaultResult = { ...DEFAULT_SCRAPING_RESULT };
    defaultResult.url = url;
    defaultResult.timestamps = {
      start: startTime,
      end: Date.now(),
      duration: Date.now() - startTime
    };
    defaultResult.error = {
      message: error instanceof Error ? error.message : 'Unknown error during scraping',
      stack: error instanceof Error ? error.stack : undefined
    };
    
    return defaultResult;
  }
}

/**
 * In the production version, this function would be implemented to:
 * 1. Launch a headless browser
 * 2. Navigate to the URL
 * 3. Wait for content to load
 * 4. Extract data based on the configuration
 * 5. Properly close resources
 * 
 * @param url URL to scrape
 * @param config Scraping configuration
 * @param taskId Optional task ID for logging
 * @returns Promise resolving to scraping results
 */
export async function scrapeProduction(
  url: string,
  config: ScraperConfig = {},
  taskId?: string
): Promise<ScrapingResult> {
  // Merge default config with provided config
  const mergedConfig = { ...DEFAULT_SCRAPER_CONFIG, ...config };
  
  // Generate a unique task ID if not provided
  const scrapingTaskId = taskId || `scrape_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const startTime = Date.now();
  
  // Log scraping task start
  try {
    taskLogger.startTask(scrapingTaskId, `Scrape URL: ${url}`);
  } catch (logError) {
    console.error('Error logging scraping start:', logError);
  }
  
  let page: Page | null = null;
  
  try {
    // Initialize browser
    const browser = await getBrowser();
    
    // Create a new page
    page = await browser.newPage();
    
    // Set viewport
    await page.setViewport({ width: 1280, height: 1024 });
    
    // Set user agent if specified
    if (mergedConfig.userAgent) {
      await page.setUserAgent(mergedConfig.userAgent);
    }
    
    // Set custom headers if specified
    if (mergedConfig.headers) {
      await page.setExtraHTTPHeaders(mergedConfig.headers);
    }
    
    // Navigate to URL with timeout
    await page.goto(url, {
      waitUntil: mergedConfig.waitForJs ? 'networkidle2' : 'domcontentloaded',
      timeout: mergedConfig.timeout
    });
    
    // Wait for specific selector if provided
    if (mergedConfig.waitForSelector) {
      await page.waitForSelector(mergedConfig.waitForSelector, {
        timeout: mergedConfig.timeout
      });
    }
    
    // Extract page title
    const title = await page.title();
    
    // Extract HTML content
    const html = await page.content();
    
    // Extract text content
    const text = await page.$eval('body', el => el.innerText);
    
    // Extract metadata if requested
    const metadata = mergedConfig.extractMetadata
      ? await extractMetadata(page)
      : { og: {}, meta: {}, links: [], images: [] };
    
    // Extract specific elements if requested
    const extractions = await extractElements(page, mergedConfig.extractElements);
    
    // Capture screenshot if requested
    let screenshot: string | undefined;
    if (mergedConfig.captureScreenshot) {
      const screenshotBuffer = await page.screenshot();
      screenshot = screenshotBuffer.toString('base64');
    }
    
    // Construct result
    const result: ScrapingResult = {
      url,
      html,
      text,
      title,
      metadata,
      extractions,
      ...(screenshot && { screenshot }),
      timestamps: {
        start: startTime,
        end: Date.now(),
        duration: Date.now() - startTime
      }
    };
    
    // Log successful completion
    try {
      taskLogger.completeTask(scrapingTaskId);
    } catch (logError) {
      console.error('Error logging scraping completion:', logError);
    }
    
    return result;
  } catch (error) {
    console.error(`Error scraping ${url}:`, error);
    
    // Log failure
    try {
      taskLogger.failTask(
        scrapingTaskId, 
        error instanceof Error ? error : new Error(`Failed to scrape ${url}`)
      );
    } catch (logError) {
      console.error('Error logging scraping failure:', logError);
    }
    
    // Return default result with error information
    const defaultResult = { ...DEFAULT_SCRAPING_RESULT };
    defaultResult.url = url;
    defaultResult.timestamps = {
      start: startTime,
      end: Date.now(),
      duration: Date.now() - startTime
    };
    defaultResult.error = {
      message: error instanceof Error ? error.message : 'Unknown error during scraping',
      stack: error instanceof Error ? error.stack : undefined
    };
    
    return defaultResult;
  } finally {
    // Always close the page
    if (page) {
      try {
        await page.close();
      } catch (closeError) {
        console.error('Error closing page:', closeError);
      }
    }
  }
}

// Export both versions, but only use the test stub by default
export default {
  scrape,
  scrapeProduction,
  closeBrowser
};