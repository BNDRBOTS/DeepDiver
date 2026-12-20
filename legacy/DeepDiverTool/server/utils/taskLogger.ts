/**
 * TaskLogger - Tracks and visualizes task execution tree
 * 
 * This is a fault-tolerant implementation that provides hierarchical logging
 * of task execution with timing and status information.
 * 
 * Design principles:
 * - All logging operations are wrapped in try/catch blocks
 * - Failures in logging do not affect main task execution
 * - Provides fallback values for all error states
 * - No external dependencies
 */

export interface TaskLoggerOptions {
  /** Maximum depth to display in tree visualization */
  maxDepth?: number;
  /** Whether to include timing information */
  includeTiming?: boolean;
  /** Whether to include error details */
  includeErrors?: boolean;
}

export interface TaskLogEntry {
  id: string;
  parentId?: string;
  name: string;
  startTime?: number;
  endTime?: number;
  status: 'pending' | 'running' | 'completed' | 'failed';
  error?: Error;
  children: string[];
}

export class TaskLogger {
  private tasks: Map<string, TaskLogEntry> = new Map();
  private options: TaskLoggerOptions;
  
  constructor(options: TaskLoggerOptions = {}) {
    this.options = {
      maxDepth: 10,
      includeTiming: true,
      includeErrors: true,
      ...options
    };
  }
  
  /**
   * Start tracking a new task
   * @param id Unique ID for the task
   * @param name Human-readable name
   * @param parentId Optional parent task ID for hierarchical tracking
   */
  startTask(id: string, name: string, parentId?: string): void {
    try {
      // Create basic task entry
      this.tasks.set(id, {
        id,
        parentId,
        name,
        startTime: Date.now(),
        status: 'running',
        children: []
      });
      
      // Add as child to parent if exists
      if (parentId && this.tasks.has(parentId)) {
        const parent = this.tasks.get(parentId);
        if (parent) {
          parent.children.push(id);
          this.tasks.set(parentId, parent);
        }
      }
    } catch (error) {
      // Log error but don't throw - non-critical operation
      console.error("[TaskLogger] Error in startTask:", error);
    }
  }
  
  /**
   * Mark a task as completed
   * @param id Task ID to mark as completed
   */
  completeTask(id: string): void {
    try {
      const task = this.tasks.get(id);
      if (task) {
        task.endTime = Date.now();
        task.status = 'completed';
        this.tasks.set(id, task);
      }
    } catch (error) {
      // Log error but don't throw - non-critical operation
      console.error("[TaskLogger] Error in completeTask:", error);
    }
  }
  
  /**
   * Mark a task as failed
   * @param id Task ID to mark as failed
   * @param error Error that caused the failure
   */
  failTask(id: string, error: Error): void {
    try {
      const task = this.tasks.get(id);
      if (task) {
        task.endTime = Date.now();
        task.status = 'failed';
        task.error = error;
        this.tasks.set(id, task);
      }
    } catch (logError) {
      // Log error but don't throw - non-critical operation
      console.error("[TaskLogger] Error in failTask:", logError);
    }
  }
  
  /**
   * Generate a visual representation of the task tree
   * @param rootId Optional root task ID to show only a subtree
   * @returns Formatted string representing the task tree
   */
  generateTaskTree(rootId?: string): string {
    try {
      // Find root tasks - either specified root or all top-level tasks
      const roots = rootId ? [rootId] : 
        Array.from(this.tasks.values())
          .filter(task => !task.parentId)
          .map(task => task.id);
      
      if (roots.length === 0) {
        return "No tasks to display";
      }
      
      let output = "Task Execution Tree:\n";
      
      // Build tree for each root
      for (const rootId of roots) {
        output += this._formatTaskTree(rootId);
      }
      
      return output;
    } catch (error) {
      // Provide safe fallback value
      console.error("[TaskLogger] Error generating task tree:", error);
      return "Error generating task tree - see logs for details";
    }
  }
  
  /**
   * Format a task tree branch recursively
   * @private
   */
  private _formatTaskTree(taskId: string, depth = 0, isLast = true): string {
    try {
      // Check maximum depth to prevent infinite recursion
      if (depth > (this.options.maxDepth || 10)) {
        return "  ".repeat(depth) + "[Maximum depth reached]\n";
      }
      
      const task = this.tasks.get(taskId);
      if (!task) {
        return "  ".repeat(depth) + "[Task not found]\n";
      }
      
      // Calculate duration if available and enabled
      let durationStr = "";
      if (this.options.includeTiming && task.startTime) {
        const endTime = task.endTime || Date.now();
        const duration = ((endTime - task.startTime) / 1000).toFixed(2);
        durationStr = ` [${duration}s]`;
      }
      
      // Status indicators using simple ASCII for maximum compatibility
      const statusSymbol = {
        'pending': '○',
        'running': '◎',
        'completed': '✓',
        'failed': '✗'
      }[task.status] || '?';
      
      // Format the current line with proper indentation for hierarchy
      const prefix = depth === 0 ? '' : 
        '  '.repeat(depth - 1) + (isLast ? '└─ ' : '├─ ');
      
      let line = `${prefix}${statusSymbol} ${task.name}${durationStr}`;
      
      // Add error information if failed and enabled
      if (this.options.includeErrors && task.status === 'failed' && task.error) {
        line += ` - Error: ${task.error.message}`;
      }
      
      line += '\n';
      
      // Process children with proper indentation
      const children = task.children || [];
      for (let i = 0; i < children.length; i++) {
        line += this._formatTaskTree(
          children[i], 
          depth + 1, 
          i === children.length - 1
        );
      }
      
      return line;
    } catch (error) {
      // Provide safe fallback
      console.error("[TaskLogger] Error formatting task tree:", error);
      return `  `.repeat(depth) + `[Error formatting task ${taskId}]\n`;
    }
  }
  
  /**
   * Get complete task statistics
   */
  getStats(): {
    total: number;
    running: number;
    completed: number;
    failed: number;
    averageDuration: number;
  } {
    try {
      const tasks = Array.from(this.tasks.values());
      
      const completed = tasks.filter(t => t.status === 'completed');
      const failed = tasks.filter(t => t.status === 'failed');
      const running = tasks.filter(t => t.status === 'running');
      
      // Calculate average duration for completed tasks
      const durations = completed
        .filter(t => t.startTime && t.endTime)
        .map(t => (t.endTime as number) - (t.startTime as number));
      
      const averageDuration = durations.length > 0 ? 
        durations.reduce((sum, val) => sum + val, 0) / durations.length : 
        0;
      
      return {
        total: tasks.length,
        running: running.length,
        completed: completed.length,
        failed: failed.length,
        averageDuration
      };
    } catch (error) {
      // Provide safe default values
      console.error("[TaskLogger] Error calculating task stats:", error);
      return {
        total: 0,
        running: 0,
        completed: 0,
        failed: 0,
        averageDuration: 0
      };
    }
  }
  
  /**
   * Clear all task data
   */
  clear(): void {
    try {
      this.tasks.clear();
    } catch (error) {
      console.error("[TaskLogger] Error clearing tasks:", error);
    }
  }
}

// Export a singleton instance for global usage
export const taskLogger = new TaskLogger();