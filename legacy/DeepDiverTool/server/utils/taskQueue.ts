import { memoryManager, ResearchTask } from './memoryManager';
import { taskLogger } from './taskLogger';

// Types
interface TaskQueueOptions {
  concurrency?: number;
  retryDelay?: number;
  maxBackoff?: number;
}

type TaskHandler<T> = (task: ResearchTask, sessionId: string) => Promise<T>;
type ProgressCallback = (progress: number, stage: string, taskId: string, sessionId: string) => void;

// Constants
const DEFAULT_OPTIONS: TaskQueueOptions = {
  concurrency: 1, // For research tasks, we process one at a time
  retryDelay: 1000, // 1 second initial retry delay
  maxBackoff: 60000 // 1 minute maximum backoff
};

// Queue processor class
export class TaskQueue {
  private options: TaskQueueOptions;
  private isProcessing: boolean = false;
  private activeTaskCount: number = 0;
  private taskHandlers: Record<string, TaskHandler<any>> = {};
  private progressCallbacks: Record<string, ProgressCallback> = {};

  constructor(options: TaskQueueOptions = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
  }

  /**
   * Register a handler for a specific task type
   */
  registerTaskHandler<T>(
    taskType: string, 
    handler: TaskHandler<T>,
    progressCallback?: ProgressCallback
  ): void {
    this.taskHandlers[taskType] = handler;
    if (progressCallback) {
      this.progressCallbacks[taskType] = progressCallback;
    }
  }

  /**
   * Start processing the queue
   */
  startProcessing(): void {
    if (this.isProcessing) return;
    
    this.isProcessing = true;
    console.log('Task queue processing started');
    this.processNext();
  }

  /**
   * Stop processing the queue
   */
  stopProcessing(): void {
    this.isProcessing = false;
    console.log('Task queue processing stopped');
  }

  /**
   * Process the next task in the queue
   */
  private async processNext(): Promise<void> {
    if (!this.isProcessing || this.activeTaskCount >= this.options.concurrency!) {
      return;
    }

    // Get all active sessions
    const memory = await this.getActiveSessions();
    if (!memory.length) {
      // Schedule next check if no active sessions
      setTimeout(() => this.processNext(), 1000);
      return;
    }

    let taskFound = false;

    // Try to find a task in each session
    for (const sessionId of memory) {
      const task = memoryManager.getNextTask(sessionId);
      
      if (task) {
        taskFound = true;
        this.activeTaskCount++;
        
        // Process the task
        this.processTask(task, sessionId)
          .finally(() => {
            this.activeTaskCount--;
            // Continue processing
            this.processNext();
          });
        
        // Only process one task at a time
        break;
      }
    }

    // If no task was found, schedule next check
    if (!taskFound) {
      setTimeout(() => this.processNext(), 1000);
    }
  }

  /**
   * Process an individual task with retry logic
   */
  private async processTask(task: ResearchTask, sessionId: string): Promise<void> {
    console.log(`Processing task ${task.id} (${task.type}) for session ${sessionId}`);
    
    // Non-critical path: Log the task in the task tree
    try {
      const taskName = `${task.type}: ${task.id.substring(0, 8)}`;
      taskLogger.startTask(task.id, taskName, sessionId);
    } catch (logError) {
      // Error in logging should not affect task processing
      console.error('Error logging task start:', logError);
    }
    
    const handler = this.taskHandlers[task.type];
    
    if (!handler) {
      console.error(`No handler registered for task type: ${task.type}`);
      memoryManager.failTask(sessionId, task.id, { message: `No handler for task type: ${task.type}` });
      
      // Non-critical path: Log task failure due to missing handler
      try {
        taskLogger.failTask(task.id, new Error(`No handler for task type: ${task.type}`));
      } catch (logError) {
        console.error('Error logging task failure:', logError);
      }
      
      return;
    }

    try {
      // Report start of processing to make progress visible
      const progressCb = this.progressCallbacks[task.type];
      if (progressCb) {
        progressCb(0, 'starting', task.id, sessionId);
      }

      // Execute the task handler
      const result = await handler(task, sessionId);
      
      // Mark task as completed
      memoryManager.completeTask(sessionId, task.id, result);
      
      console.log(`Task ${task.id} completed successfully`);
      
      // Non-critical path: Log task completion in task tree
      try {
        taskLogger.completeTask(task.id);
      } catch (logError) {
        console.error('Error logging task completion:', logError);
      }
      
      // Report completion
      if (progressCb) {
        progressCb(100, 'completed', task.id, sessionId);
      }
      
    } catch (error) {
      console.error(`Error processing task ${task.id}:`, error);
      
      // Calculate backoff delay using exponential backoff
      const backoffDelay = Math.min(
        this.options.maxBackoff!,
        this.options.retryDelay! * Math.pow(2, task.retryCount)
      );
      
      console.log(`Task ${task.id} failed, will retry in ${backoffDelay}ms (retry ${task.retryCount + 1}/${task.maxRetries})`);
      
      // Report error progress
      const progressCb = this.progressCallbacks[task.type];
      if (progressCb) {
        progressCb(
          Math.min(80, 10 + (task.retryCount * 10)), 
          'retrying', 
          task.id, 
          sessionId
        );
      }
      
      // Non-critical path: Log task failure in task tree if it's the final retry
      try {
        if (task.retryCount >= task.maxRetries - 1) {
          // This is the last retry, log as a permanent failure
          taskLogger.failTask(task.id, error instanceof Error ? error : new Error(String(error)));
        } else {
          // This task will be retried, update the logger
          // We'll mark it as failed and then it will get a new task when retried
          taskLogger.failTask(task.id, new Error(`Retry ${task.retryCount + 1}/${task.maxRetries}: ${error instanceof Error ? error.message : String(error)}`));
        }
      } catch (logError) {
        console.error('Error logging task failure:', logError);
      }
      
      // Mark as failed (will be retried if retries remaining)
      memoryManager.failTask(sessionId, task.id, error);
      
      // Delay before next task to allow for backoff
      await new Promise(resolve => setTimeout(resolve, backoffDelay));
    }
  }

  /**
   * Get all active session IDs
   */
  private async getActiveSessions(): Promise<string[]> {
    // This would be replaced with a query to get active sessions
    // For now, we'll use a simple approach to get all sessions
    const memory = memoryManager.getPersistentData<string[]>('activeSessions') || [];
    return memory;
  }

  /**
   * Add a session to the active sessions list
   */
  registerActiveSession(sessionId: string): void {
    const activeSessions = memoryManager.getPersistentData<string[]>('activeSessions') || [];
    if (!activeSessions.includes(sessionId)) {
      activeSessions.push(sessionId);
      memoryManager.setPersistentData('activeSessions', activeSessions);
      
      // Non-critical path: Log session start in the task tree
      try {
        taskLogger.startTask(sessionId, `Session: ${sessionId.substring(0, 8)}`);
      } catch (logError) {
        console.error('Error logging session start:', logError);
      }
    }
  }

  /**
   * Remove a session from the active sessions list
   */
  unregisterActiveSession(sessionId: string): void {
    const activeSessions = memoryManager.getPersistentData<string[]>('activeSessions') || [];
    const filtered = activeSessions.filter(id => id !== sessionId);
    memoryManager.setPersistentData('activeSessions', filtered);
    
    // Non-critical path: Log session completion in the task tree
    try {
      taskLogger.completeTask(sessionId);
    } catch (logError) {
      console.error('Error logging session completion:', logError);
    }
  }
  
  /**
   * Get the task tree visualization for debugging
   * This is a non-critical helper method that uses the TaskLogger
   */
  getTaskTree(sessionId?: string): string {
    try {
      return taskLogger.generateTaskTree(sessionId);
    } catch (error) {
      console.error('Error generating task tree:', error);
      return 'Error generating task tree - see logs for details';
    }
  }
}

// Create singleton instance
export const taskQueue = new TaskQueue();

// Start processing by default
taskQueue.startProcessing();