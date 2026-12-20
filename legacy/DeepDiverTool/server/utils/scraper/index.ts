/**
 * Scraper Module - Headless content extraction and transformation system
 * 
 * This module provides a fault-tolerant, modular system for:
 * 1. Scraping web content (static and dynamic)
 * 2. Transforming extracted content
 * 3. Generating pseudocode from transformations
 * 4. Rendering content in various formats
 * 
 * All operations are fully isolated, logged, and have proper error handling
 * with safe defaults. The system is designed to be modular and extensible.
 */

import { v4 as uuidv4 } from 'uuid';
import { memoryManager } from '../memoryManager';
import { taskLogger } from '../taskLogger';
import { ScraperConfig } from './types';
import webScraper from './webScraper';
import transformer from './transformer';
import pseudocodeGenerator, { PseudocodeOptions } from './pseudocodeGenerator';

// Interface for rendering options
export interface RenderingOptions {
  transformationId: string;
  format?: 'html' | 'markdown' | 'text' | 'json';
  includeOriginalData?: boolean;
}

// Result from rendering operation
export interface RenderingResult {
  transformationId: string;
  format: string;
  renderedContent: string;
  includesOriginalData: boolean;
  timestamps: {
    start: number;
    end: number;
    duration: number;
  };
  error?: {
    message: string;
    code?: string;
    stack?: string;
  };
}

// Default/fallback for rendering results when errors occur
export const DEFAULT_RENDERING_RESULT: RenderingResult = {
  transformationId: '',
  format: 'text',
  renderedContent: '',
  includesOriginalData: false,
  timestamps: {
    start: 0,
    end: 0,
    duration: 0
  }
};

/**
 * Scraping session interface to manage the state and progress of scraping operations
 */
class ScraperSession {
  id: string;
  userId: string | null;
  tasks: Map<string, any>;
  results: Map<string, any>;
  inProgress: boolean;
  completed: boolean;
  createdAt: number;
  
  constructor(id: string, userId: string | null = null) {
    this.id = id;
    this.userId = userId;
    this.tasks = new Map();
    this.results = new Map();
    this.inProgress = false;
    this.completed = false;
    this.createdAt = Date.now();
  }
}

// Store all active scraping sessions
const sessions = new Map<string, ScraperSession>();

/**
 * Initialize a new scraping session
 * 
 * @param userId Optional user ID associated with the session
 * @returns The new session ID
 */
export function initSession(userId: string | null = null): string {
  const sessionId = uuidv4();
  sessions.set(sessionId, new ScraperSession(sessionId, userId));
  
  try {
    const taskId = `init_session_${sessionId}`;
    taskLogger.startTask(taskId, `Initialize scraping session: ${sessionId}`);
    taskLogger.completeTask(taskId);
  } catch (error) {
    console.error('Error logging session initialization:', error);
  }
  
  return sessionId;
}

/**
 * Queue a scraping task for later processing
 * 
 * @param sessionId Session ID
 * @param url URL to scrape
 * @param config Scraping configuration
 * @returns Task ID
 */
export function queueScrapingTask(
  sessionId: string,
  url: string,
  config: ScraperConfig = {}
): string {
  const session = getSession(sessionId);
  const taskId = `scrape_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  
  session.tasks.set(taskId, {
    type: 'scrape',
    url,
    config,
    queued: Date.now(),
    status: 'pending'
  });
  
  return taskId;
}

/**
 * Queue a transformation task for later processing
 * 
 * @param sessionId Session ID
 * @param transformations Array of transformation operations
 * @returns Task ID
 */
export function queueTransformationTask(
  sessionId: string,
  transformations: any[]
): string {
  const session = getSession(sessionId);
  const taskId = `transform_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  
  session.tasks.set(taskId, {
    type: 'transform',
    transformations,
    queued: Date.now(),
    status: 'pending'
  });
  
  return taskId;
}

/**
 * Queue a pseudocode generation task for later processing
 * 
 * @param sessionId Session ID
 * @param options Pseudocode generation options
 * @returns Task ID
 */
export function queuePseudocodeTask(
  sessionId: string,
  options: PseudocodeOptions = {}
): string {
  const session = getSession(sessionId);
  const taskId = `pseudocode_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  
  session.tasks.set(taskId, {
    type: 'pseudocode',
    options,
    queued: Date.now(),
    status: 'pending'
  });
  
  return taskId;
}

/**
 * Queue a rendering task for later processing
 * 
 * @param sessionId Session ID
 * @param options Rendering options
 * @returns Task ID
 */
export function queueRenderingTask(
  sessionId: string,
  options: RenderingOptions
): string {
  const session = getSession(sessionId);
  const taskId = `render_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  
  session.tasks.set(taskId, {
    type: 'render',
    options,
    queued: Date.now(),
    status: 'pending'
  });
  
  return taskId;
}

/**
 * Process all pending tasks for a session
 * 
 * @param sessionId Session ID
 */
export async function processAllTasks(sessionId: string): Promise<void> {
  const session = getSession(sessionId);
  if (session.inProgress) {
    return; // Already processing
  }
  
  session.inProgress = true;
  
  try {
    const taskId = `process_all_${sessionId}`;
    taskLogger.startTask(taskId, `Process all tasks for session: ${sessionId}`);
    
    const pendingTasks = Array.from(session.tasks.entries())
      .filter(([_, task]) => task.status === 'pending')
      .sort((a, b) => a[1].queued - b[1].queued); // Process oldest first
    
    for (const [taskId, task] of pendingTasks) {
      try {
        task.status = 'processing';
        task.startedAt = Date.now();
        
        switch (task.type) {
          case 'scrape':
            await processScrapeTask(session, taskId, task);
            break;
            
          case 'transform':
            await processTransformTask(session, taskId, task);
            break;
            
          case 'pseudocode':
            await processPseudocodeTask(session, taskId, task);
            break;
            
          case 'render':
            await processRenderTask(session, taskId, task);
            break;
            
          default:
            task.status = 'failed';
            task.error = {
              message: `Unknown task type: ${task.type}`
            };
        }
      } catch (error) {
        console.error(`Error processing task ${taskId}:`, error);
        task.status = 'failed';
        task.error = {
          message: error instanceof Error ? error.message : 'Unknown error',
          stack: error instanceof Error ? error.stack : undefined
        };
      } finally {
        task.completedAt = Date.now();
      }
    }
    
    session.completed = Array.from(session.tasks.values())
      .every(task => task.status === 'completed' || task.status === 'failed');
    
    taskLogger.completeTask(taskId);
  } catch (error) {
    console.error(`Error processing tasks for session ${sessionId}:`, error);
  } finally {
    session.inProgress = false;
  }
}

/**
 * Process a scraping task
 */
async function processScrapeTask(session: ScraperSession, taskId: string, task: any): Promise<void> {
  // We're using the test stub version for now
  const result = await webScraper.scrape(task.url, task.config, taskId);
  
  // Store the result
  session.results.set(taskId, result);
  
  // Update task status
  task.status = 'completed';
  task.result = taskId; // Reference to the result
}

/**
 * Process a transformation task
 */
async function processTransformTask(session: ScraperSession, taskId: string, task: any): Promise<void> {
  const transformationResults = [];
  
  // Find the latest scraping result
  const scrapingResults = findLatestTaskOfType(session, 'scrape');
  if (!scrapingResults) {
    throw new Error('No scraping results available for transformation');
  }
  
  // Apply each transformation
  for (const transformationOp of task.transformations) {
    const result = await transformer.transform(session.results.get(scrapingResults), transformationOp, taskId);
    transformationResults.push(result);
  }
  
  // Store the results
  session.results.set(taskId, transformationResults);
  
  // Update task status
  task.status = 'completed';
  task.result = taskId; // Reference to the result
}

/**
 * Process a pseudocode generation task
 */
async function processPseudocodeTask(session: ScraperSession, taskId: string, task: any): Promise<void> {
  // Find the latest transformation result
  const transformationResult = findLatestTaskOfType(session, 'transform');
  if (!transformationResult) {
    throw new Error('No transformation results available for pseudocode generation');
  }
  
  const transformationData = session.results.get(transformationResult);
  const pseudocodeResults = [];
  
  // Generate pseudocode for each transformation
  for (const transformation of Array.isArray(transformationData) ? transformationData : [transformationData]) {
    const result = await pseudocodeGenerator.generatePseudocode(transformation, task.options, taskId);
    pseudocodeResults.push(result);
  }
  
  // Store the results
  session.results.set(taskId, pseudocodeResults);
  
  // Update task status
  task.status = 'completed';
  task.result = taskId; // Reference to the result
}

/**
 * Process a rendering task
 */
async function processRenderTask(session: ScraperSession, taskId: string, task: any): Promise<void> {
  // For now, this is a stub implementation
  const { transformationId, format = 'text', includeOriginalData = false } = task.options;
  
  // Find the requested transformation
  if (!session.results.has(transformationId)) {
    throw new Error(`Transformation with ID ${transformationId} not found`);
  }
  
  const transformationData = session.results.get(transformationId);
  const startTime = Date.now();
  
  try {
    // Stub implementation: Format the data as requested
    let renderedContent = '';
    
    switch (format) {
      case 'html':
        renderedContent = `<div class="rendered-content">${JSON.stringify(transformationData, null, 2)}</div>`;
        break;
        
      case 'markdown':
        renderedContent = `# Rendered Content\n\n\`\`\`json\n${JSON.stringify(transformationData, null, 2)}\n\`\`\``;
        break;
        
      case 'json':
        renderedContent = JSON.stringify(transformationData, null, 2);
        break;
        
      case 'text':
      default:
        renderedContent = typeof transformationData === 'string' 
          ? transformationData 
          : JSON.stringify(transformationData, null, 2);
    }
    
    // Include original data if requested
    if (includeOriginalData) {
      const originalTask = findTaskForResult(session, transformationId);
      if (originalTask) {
        const originalType = originalTask.type;
        const sourceData = findSourceDataForTask(session, originalTask);
        
        switch (format) {
          case 'html':
            renderedContent += `<div class="original-data"><h2>Original Data</h2><pre>${JSON.stringify(sourceData, null, 2)}</pre></div>`;
            break;
            
          case 'markdown':
            renderedContent += `\n\n## Original Data\n\n\`\`\`json\n${JSON.stringify(sourceData, null, 2)}\n\`\`\``;
            break;
            
          case 'json':
            renderedContent = JSON.stringify({
              rendered: transformationData,
              original: sourceData
            }, null, 2);
            break;
            
          case 'text':
          default:
            renderedContent += `\n\n--- Original Data ---\n\n${JSON.stringify(sourceData, null, 2)}`;
        }
      }
    }
    
    // Create result
    const result: RenderingResult = {
      transformationId,
      format,
      renderedContent,
      includesOriginalData: includeOriginalData,
      timestamps: {
        start: startTime,
        end: Date.now(),
        duration: Date.now() - startTime
      }
    };
    
    // Store the result
    session.results.set(taskId, result);
    
    // Update task status
    task.status = 'completed';
    task.result = taskId; // Reference to the result
  } catch (error) {
    console.error(`Error rendering content for transformation ${transformationId}:`, error);
    
    // Create error result
    const errorResult = { ...DEFAULT_RENDERING_RESULT };
    errorResult.transformationId = transformationId;
    errorResult.format = format;
    errorResult.includesOriginalData = includeOriginalData;
    errorResult.timestamps = {
      start: startTime,
      end: Date.now(),
      duration: Date.now() - startTime
    };
    errorResult.error = {
      message: error instanceof Error ? error.message : 'Unknown error during rendering',
      stack: error instanceof Error ? error.stack : undefined
    };
    
    // Store the error result
    session.results.set(taskId, errorResult);
    
    // Update task status
    task.status = 'failed';
    task.error = errorResult.error;
    task.result = taskId; // Reference to the result
    
    throw error;
  }
}

/**
 * Get a session by ID or throw an error if not found
 */
function getSession(sessionId: string): ScraperSession {
  const session = sessions.get(sessionId);
  if (!session) {
    throw new Error(`Session ${sessionId} not found`);
  }
  return session;
}

/**
 * Get the status of a scraping session
 * 
 * @param sessionId Session ID
 * @returns Session status
 */
export function getSessionStatus(sessionId: string): any {
  try {
    const session = getSession(sessionId);
    
    // Calculate task status counts
    const taskCounts = {
      pending: 0,
      processing: 0,
      completed: 0,
      failed: 0,
      total: session.tasks.size
    };
    
    // Count tasks by status
    for (const task of session.tasks.values()) {
      taskCounts[task.status]++;
    }
    
    return {
      sessionId: session.sessionId,
      userId: session.userId,
      inProgress: session.inProgress,
      completed: session.completed,
      createdAt: session.createdAt,
      tasks: taskCounts,
      taskList: Array.from(session.tasks.entries()).map(([id, task]) => ({
        id,
        type: task.type,
        status: task.status,
        queued: task.queued,
        startedAt: task.startedAt,
        completedAt: task.completedAt,
        error: task.error
      }))
    };
  } catch (error) {
    console.error(`Error getting session status for ${sessionId}:`, error);
    return {
      sessionId,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

/**
 * Get the progress and results of a scraping session
 * 
 * @param sessionId Session ID
 * @returns Session progress and results
 */
export function getSessionProgress(sessionId: string): any {
  try {
    const session = getSession(sessionId);
    const status = getSessionStatus(sessionId);
    
    // Get the latest results for each type
    const latestResults = {
      scrape: findLatestTaskOfType(session, 'scrape'),
      transform: findLatestTaskOfType(session, 'transform'),
      pseudocode: findLatestTaskOfType(session, 'pseudocode'),
      render: findLatestTaskOfType(session, 'render')
    };
    
    // Compile results
    const results: Record<string, any> = {};
    for (const [type, taskId] of Object.entries(latestResults)) {
      if (taskId && session.results.has(taskId)) {
        results[type] = session.results.get(taskId);
      }
    }
    
    return {
      ...status,
      results
    };
  } catch (error) {
    console.error(`Error getting session progress for ${sessionId}:`, error);
    return {
      sessionId,
      error: error instanceof Error ? error.message : 'Unknown error'
    };
  }
}

/**
 * Find the latest task of a given type in a session
 */
function findLatestTaskOfType(session: ScraperSession, type: string): string | null {
  const tasks = Array.from(session.tasks.entries())
    .filter(([_, task]) => task.type === type && task.status === 'completed')
    .sort((a, b) => (b[1].completedAt || 0) - (a[1].completedAt || 0));
  
  return tasks.length > 0 ? tasks[0][0] : null;
}

/**
 * Find the task that produced a given result
 */
function findTaskForResult(session: ScraperSession, resultId: string): any | null {
  for (const [taskId, task] of session.tasks.entries()) {
    if (taskId === resultId) {
      return task;
    }
  }
  return null;
}

/**
 * Find the source data for a task
 */
function findSourceDataForTask(session: ScraperSession, task: any): any | null {
  switch (task.type) {
    case 'transform':
      const scrapeId = findLatestTaskOfType(session, 'scrape');
      return scrapeId ? session.results.get(scrapeId) : null;
      
    case 'pseudocode':
      const transformId = findLatestTaskOfType(session, 'transform');
      return transformId ? session.results.get(transformId) : null;
      
    case 'render':
      return task.options?.transformationId ? session.results.get(task.options.transformationId) : null;
      
    default:
      return null;
  }
}

// Export the module
export default {
  initSession,
  queueScrapingTask,
  queueTransformationTask,
  queuePseudocodeTask,
  queueRenderingTask,
  processAllTasks,
  getSessionStatus,
  getSessionProgress
};