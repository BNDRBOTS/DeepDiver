/**
 * Bounded, in-memory task log for diagnostics (tree view + counters). Never
 * used for billing or durable state. Wired into the scraper so every job
 * (scrape / transform / pseudocode / render) is recorded with timing.
 *
 * Legacy module name (`server/utils/taskLogger`) and public surface preserved:
 * `TaskLoggerOptions`, `TaskLogEntry`, `TaskLogger` (startTask, completeTask,
 * failTask, generateTaskTree, getStats, clear) and the `taskLogger` singleton.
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
  name: string;
  parentId?: string;
  status: "running" | "completed" | "failed";
  startedAt: number;
  endedAt?: number;
  /** Legacy field names kept for compatibility with existing callers. */
  startTime: number;
  endTime?: number;
  error?: string;
}

const MAX_ENTRIES = 500;

export class TaskLogger {
  private tasks = new Map<string, TaskLogEntry>();
  private readonly options: Required<TaskLoggerOptions>;

  constructor(options: TaskLoggerOptions = {}) {
    this.options = { maxDepth: 10, includeTiming: true, includeErrors: true, ...options };
  }

  /** Record a task as started (legacy name). */
  startTask(id: string, name: string, parentId?: string): void {
    const now = Date.now();
    this.tasks.set(id, { id, name, parentId, status: "running", startedAt: now, startTime: now });
    this.prune();
  }

  /** Alias kept from the compatibility layer. */
  start(id: string, name: string, parentId?: string): void {
    this.startTask(id, name, parentId);
  }

  completeTask(id: string): void {
    const entry = this.tasks.get(id);
    if (entry && entry.status === "running") {
      const now = Date.now();
      entry.status = "completed";
      entry.endedAt = now;
      entry.endTime = now;
    }
  }

  complete(id: string): void {
    this.completeTask(id);
  }

  failTask(id: string, error: unknown): void {
    const entry = this.tasks.get(id);
    if (entry && entry.status === "running") {
      const now = Date.now();
      entry.status = "failed";
      entry.endedAt = now;
      entry.endTime = now;
      entry.error = error instanceof Error ? error.message : String(error);
    }
  }

  fail(id: string, error: unknown): void {
    this.failTask(id, error);
  }

  /** Run fn between start/complete/fail for a task id. */
  async track<T>(id: string, name: string, fn: () => Promise<T> | T, parentId?: string): Promise<T> {
    this.startTask(id, name, parentId);
    try {
      const out = await fn();
      this.completeTask(id);
      return out;
    } catch (err) {
      this.failTask(id, err);
      throw err;
    }
  }

  get(id: string): TaskLogEntry | undefined {
    return this.tasks.get(id);
  }

  list(): TaskLogEntry[] {
    return [...this.tasks.values()].sort((a, b) => a.startedAt - b.startedAt);
  }

  /** Compact counters for diagnostics endpoints. */
  counts(): { running: number; completed: number; failed: number } {
    const counts = { running: 0, completed: 0, failed: 0 };
    for (const t of this.tasks.values()) counts[t.status]++;
    return counts;
  }

  /** Render the recorded tasks as an indented tree with optional timings. */
  generateTaskTree(rootId?: string): string {
    const roots = rootId ? [rootId] : [...this.tasks.values()].filter((t) => !t.parentId).map((t) => t.id);
    if (roots.length === 0) return "No tasks to display";
    const symbol: Record<TaskLogEntry["status"], string> = { running: "◎", completed: "✓", failed: "✗" };
    const lines: string[] = ["Task Execution Tree:"];
    const render = (id: string, depth: number) => {
      if (depth > this.options.maxDepth) {
        lines.push(`${"  ".repeat(depth)}[Maximum depth reached]`);
        return;
      }
      const task = this.tasks.get(id);
      if (!task) {
        lines.push(`${"  ".repeat(depth)}[Task not found]`);
        return;
      }
      const duration = this.options.includeTiming ? ` [${(((task.endTime ?? Date.now()) - task.startTime) / 1000).toFixed(2)}s]` : "";
      const err = this.options.includeErrors && task.error ? ` - Error: ${task.error}` : "";
      lines.push(`${"  ".repeat(depth)}${symbol[task.status] ?? "?"} ${task.name}${duration}${err}`);
      for (const child of this.tasks.values()) {
        if (child.parentId === id) render(child.id, depth + 1);
      }
    };
    for (const root of roots) render(root, 0);
    return lines.join("\n");
  }

  getStats(): { total: number; running: number; completed: number; failed: number; averageDuration: number } {
    const tasks = [...this.tasks.values()];
    const completed = tasks.filter((t) => t.status === "completed");
    const durations = completed.map((t) => (t.endTime ?? t.startTime) - t.startTime);
    const averageDuration = durations.length > 0 ? durations.reduce((sum, d) => sum + d, 0) / durations.length : 0;
    return {
      total: tasks.length,
      running: tasks.filter((t) => t.status === "running").length,
      completed: completed.length,
      failed: tasks.filter((t) => t.status === "failed").length,
      averageDuration,
    };
  }

  clear(): void {
    this.tasks.clear();
  }

  private prune(): void {
    if (this.tasks.size <= MAX_ENTRIES) return;
    const oldest = [...this.tasks.values()].sort((a, b) => a.startedAt - b.startedAt).slice(0, this.tasks.size - MAX_ENTRIES);
    for (const entry of oldest) this.tasks.delete(entry.id);
  }
}

export const taskLogger = new TaskLogger();

export default TaskLogger;
