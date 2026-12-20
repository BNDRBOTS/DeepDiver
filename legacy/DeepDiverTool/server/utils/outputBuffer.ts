import { memoryManager } from './memoryManager';
import { autoSummarizer } from './autoSummarizer';
import { taskLogger } from './taskLogger';

// Types
interface BufferChunk {
  id: string;
  sessionId: string;
  taskId: string;
  data: any;
  timestamp: number;
  order: number;
  final: boolean;
}

interface OutputStreamOptions {
  // Time in ms to keep buffers in memory after completion
  bufferRetention?: number;
  
  // Auto-flush buffer after reaching this size
  autoFlushSize?: number;
  
  // Callback on buffer flush
  onFlush?: (sessionId: string, taskId: string, data: any) => void;
  
  // Auto-summarization settings (disabled by default)
  summarization?: {
    // Whether to enable automatic summarization
    enabled: boolean;
    
    // Maximum length for summaries
    maxLength?: number;
    
    // Format of summary
    format?: 'text' | 'json';
    
    // Include metadata in summary
    includeMetadata?: boolean;
  };
}

/**
 * OutputBuffer - Manages progressive output streams
 * allowing for content to be buffered and flushed incrementally
 */
export class OutputBuffer {
  private buffers: Record<string, BufferChunk[]> = {};
  private options: OutputStreamOptions;
  
  constructor(options: OutputStreamOptions = {}) {
    this.options = {
      bufferRetention: 30 * 60 * 1000, // 30 minutes
      autoFlushSize: 50, // Auto-flush after 50 chunks
      // Default summarization settings (disabled by default)
      summarization: {
        enabled: false,
        maxLength: 200,
        format: 'text',
        includeMetadata: true
      },
      ...options
    };
    
    // Set up periodic cleanup
    setInterval(() => this.cleanupBuffers(), 5 * 60 * 1000); // Cleanup every 5 minutes
  }
  
  /**
   * Create a buffer key from session and task IDs
   */
  private getBufferKey(sessionId: string, taskId: string): string {
    return `${sessionId}:${taskId}`;
  }
  
  /**
   * Add content to the output buffer
   */
  appendToBuffer(
    sessionId: string, 
    taskId: string, 
    data: any,
    options: { 
      final?: boolean,
      order?: number, 
      save?: boolean
    } = {}
  ): string {
    const bufferKey = this.getBufferKey(sessionId, taskId);
    const chunkId = `chunk_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    
    // Initialize buffer if needed
    if (!this.buffers[bufferKey]) {
      this.buffers[bufferKey] = [];
    }
    
    // Determine chunk order
    const order = options.order ?? this.buffers[bufferKey].length;
    
    // Create new chunk
    const chunk: BufferChunk = {
      id: chunkId,
      sessionId,
      taskId,
      data,
      timestamp: Date.now(),
      order,
      final: !!options.final
    };
    
    // Add to buffer
    this.buffers[bufferKey].push(chunk);
    
    // Sort buffer by order to ensure proper sequence
    this.buffers[bufferKey].sort((a, b) => a.order - b.order);
    
    // Save to persistent storage if requested
    if (options.save) {
      this.saveBufferCheckpoint(sessionId, taskId);
    }
    
    // Auto-flush if buffer gets too large
    if (this.buffers[bufferKey].length >= this.options.autoFlushSize!) {
      this.flushBuffer(sessionId, taskId, false);
    }
    
    return chunkId;
  }
  
  /**
   * Save current buffer state as a checkpoint in the memory system
   */
  saveBufferCheckpoint(sessionId: string, taskId: string): boolean {
    const bufferKey = this.getBufferKey(sessionId, taskId);
    const buffer = this.buffers[bufferKey];
    
    if (!buffer) return false;
    
    // Get aggregated data
    const fullContent = this.aggregateBuffer(sessionId, taskId);
    
    // Save as checkpoint
    return memoryManager.saveTaskCheckpoint(sessionId, taskId, {
      type: 'buffer_checkpoint',
      content: fullContent,
      timestamp: Date.now()
    });
  }
  
  /**
   * Retrieve a specific chunk from the buffer
   */
  getChunk(sessionId: string, taskId: string, chunkId: string): BufferChunk | null {
    const bufferKey = this.getBufferKey(sessionId, taskId);
    const buffer = this.buffers[bufferKey];
    
    if (!buffer) return null;
    
    return buffer.find(chunk => chunk.id === chunkId) || null;
  }
  
  /**
   * Combine all chunks in the buffer to create the full content
   */
  aggregateBuffer(sessionId: string, taskId: string): any {
    const bufferKey = this.getBufferKey(sessionId, taskId);
    const buffer = this.buffers[bufferKey];
    
    if (!buffer || buffer.length === 0) {
      // Try to recover from persistent storage
      const session = memoryManager.getSession(sessionId);
      if (session) {
        const task = session.state.completedTasks.find(t => t.id === taskId);
        if (task && task.checkpoints && task.checkpoints.length > 0) {
          // Return the latest checkpoint data
          const latestCheckpoint = task.checkpoints[task.checkpoints.length - 1];
          return latestCheckpoint.data.content;
        }
      }
      return null;
    }
    
    // For simple case (string buffer), concatenate
    if (typeof buffer[0].data === 'string') {
      return buffer.map(chunk => chunk.data).join('');
    }
    
    // For JSON data, try to merge or concatenate arrays
    if (Array.isArray(buffer[0].data)) {
      return buffer.flatMap(chunk => chunk.data);
    }
    
    // For objects, merge them
    if (typeof buffer[0].data === 'object') {
      const result = {};
      buffer.forEach(chunk => {
        if (chunk.data) {
          Object.assign(result, chunk.data);
        }
      });
      return result;
    }
    
    // As a fallback, return the last chunk's data
    return buffer[buffer.length - 1].data;
  }
  
  /**
   * Flush the buffer and optionally clear it
   */
  flushBuffer(sessionId: string, taskId: string, clear: boolean = true): any {
    const aggregated = this.aggregateBuffer(sessionId, taskId);
    
    // Invoke flush callback if provided
    if (this.options.onFlush && aggregated) {
      this.options.onFlush(sessionId, taskId, aggregated);
    }
    
    // Clear buffer if requested
    if (clear) {
      const bufferKey = this.getBufferKey(sessionId, taskId);
      
      // Mark buffer for cleanup instead of deleting immediately
      if (this.buffers[bufferKey]) {
        const lastChunk = this.buffers[bufferKey][this.buffers[bufferKey].length - 1];
        lastChunk.final = true; // Mark as final
      }
    }
    
    return aggregated;
  }
  
  /**
   * Resume a buffer from the last checkpoint
   */
  resumeBufferFromCheckpoint(sessionId: string, taskId: string): any {
    // Check if we already have a buffer
    const bufferKey = this.getBufferKey(sessionId, taskId);
    if (this.buffers[bufferKey] && this.buffers[bufferKey].length > 0) {
      return this.aggregateBuffer(sessionId, taskId);
    }
    
    // Try to recover from checkpoints
    const session = memoryManager.getSession(sessionId);
    if (!session) return null;
    
    // Look for task in current and completed tasks
    const task = session.state.currentTask?.id === taskId 
      ? session.state.currentTask 
      : session.state.completedTasks.find(t => t.id === taskId);
    
    if (task && task.checkpoints && task.checkpoints.length > 0) {
      // Get last checkpoint
      const latestCheckpoint = task.checkpoints[task.checkpoints.length - 1];
      
      // Create a new buffer with the checkpoint content
      this.buffers[bufferKey] = [{
        id: `checkpoint_${Date.now()}`,
        sessionId,
        taskId,
        data: latestCheckpoint.data.content,
        timestamp: Date.now(),
        order: 0,
        final: false
      }];
      
      return latestCheckpoint.data.content;
    }
    
    return null;
  }
  
  /**
   * Clean up old buffers
   */
  private cleanupBuffers(): void {
    const now = Date.now();
    
    Object.keys(this.buffers).forEach(bufferKey => {
      const buffer = this.buffers[bufferKey];
      
      // Check if buffer is final and retention period has passed
      const lastChunk = buffer[buffer.length - 1];
      if (lastChunk.final && now - lastChunk.timestamp > this.options.bufferRetention!) {
        delete this.buffers[bufferKey];
      }
    });
  }
  
  /**
   * Generate a summary of the buffer content
   * This is a non-critical utility method that doesn't affect the core buffer functionality
   * 
   * @param sessionId The session ID
   * @param taskId The task ID
   * @param options Summarization options (overrides defaults)
   * @returns A summary of the content, or null if summarization fails
   */
  summarizeBuffer(
    sessionId: string, 
    taskId: string, 
    options?: {
      maxLength?: number;
      format?: 'text' | 'json';
      includeMetadata?: boolean;
    }
  ): { summary: string; raw: any } | null {
    try {
      // Start subtask tracking for non-critical logging
      const logTaskId = `summarize_${sessionId}_${taskId}_${Date.now()}`;
      
      try {
        taskLogger.startTask(logTaskId, `Summarize buffer: ${taskId.substring(0, 8)}`, taskId);
      } catch (logError) {
        console.error("Error logging summarization start:", logError);
        // Continue execution even if logging fails
      }
      
      // Get the full content from the buffer
      const content = this.aggregateBuffer(sessionId, taskId);
      
      // If no content, return null
      if (content === null) {
        try {
          taskLogger.failTask(logTaskId, new Error("No content to summarize"));
        } catch (logError) {
          console.error("Error logging summarization failure:", logError);
        }
        
        return null;
      }
      
      // Combine defaults from class options with per-call options
      const summaryOptions = {
        maxLength: options?.maxLength || this.options.summarization?.maxLength || 200,
        format: options?.format || this.options.summarization?.format || 'text',
        includeMetadata: options?.includeMetadata !== undefined ? 
          options.includeMetadata : 
          this.options.summarization?.includeMetadata !== undefined ?
            this.options.summarization.includeMetadata :
            true
      };
      
      // Generate the summary
      const summary = autoSummarizer.summarize(content, summaryOptions);
      
      // Mark summarization as complete in the task log
      try {
        taskLogger.completeTask(logTaskId);
      } catch (logError) {
        console.error("Error logging summarization completion:", logError);
      }
      
      return {
        summary,
        raw: content
      };
    } catch (error) {
      console.error("Error summarizing buffer:", error);
      
      // Log the error, but don't throw - non-critical operation
      try {
        const logTaskId = `summarize_${sessionId}_${taskId}_${Date.now()}`;
        taskLogger.failTask(
          logTaskId, 
          error instanceof Error ? error : new Error(String(error))
        );
      } catch (logError) {
        console.error("Error logging summarization error:", logError);
      }
      
      // Return null as fallback
      return null;
    }
  }
  
  /**
   * Get the buffer with an optional summary
   * This method extends aggregateBuffer with summarization capability
   * but falls back to the raw data if summarization fails or is disabled
   * 
   * @param sessionId The session ID
   * @param taskId The task ID
   * @param includeSummary Whether to include a summary
   * @param summaryOptions Options for summarization
   */
  getBufferWithSummary(
    sessionId: string,
    taskId: string,
    includeSummary: boolean = false,
    summaryOptions?: {
      maxLength?: number;
      format?: 'text' | 'json';
      includeMetadata?: boolean;
    }
  ): {
    content: any;
    summary?: string;
  } {
    // First get the raw content
    const content = this.aggregateBuffer(sessionId, taskId);
    
    // If summarization is not requested or content is null, return content only
    if (!includeSummary || content === null) {
      return { content };
    }
    
    // Try to generate summary
    try {
      const summarized = this.summarizeBuffer(sessionId, taskId, summaryOptions);
      
      if (summarized) {
        return {
          content,
          summary: summarized.summary
        };
      }
    } catch (error) {
      // If summarization fails, just log and continue
      console.error("Error adding summary to buffer:", error);
    }
    
    // Fallback to content only
    return { content };
  }
}

// Create singleton instance
export const outputBuffer = new OutputBuffer({
  onFlush: (sessionId, taskId, data) => {
    console.log(`Buffer flushed for session ${sessionId}, task ${taskId}`);
    // Here we would trigger any necessary updates or notifications
  }
});