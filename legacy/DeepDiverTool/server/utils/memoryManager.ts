import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { taskLogger } from './taskLogger';

// Types for memory storage
interface CachedItem<T> {
  value: T;
  timestamp: number;
  expiresAt: number;
}

interface SessionMemory {
  sessions: Record<string, SessionData>;
  globalCache: Record<string, CachedItem<any>>;
  persistentStorage: Record<string, any>;
}

interface SessionData {
  id: string;
  created: number;
  lastAccessed: number;
  state: {
    currentTask?: ResearchTask;
    completedTasks: ResearchTask[];
    progressData: Record<string, any>;
    pendingQueue: ResearchTask[];
    cache: Record<string, CachedItem<any>>;
  };
}

export interface ResearchTask {
  id: string;
  type: 'outline' | 'section' | 'references' | 'introduction' | 'executive_summary' | 'conclusion' | 'scraping' | 'transformation' | 'pseudocode' | 'rendering';
  status: 'pending' | 'in-progress' | 'completed' | 'failed';
  payload: any;
  result?: any;
  checkpoints?: any[];
  retryCount: number;
  maxRetries: number;
  priority: number;
  dependencies?: string[];
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
}

// Constants
const MEMORY_STORAGE_PATH = path.join(process.cwd(), 'data', 'memory-storage.json');
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days in milliseconds
const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours in milliseconds
const MEMORY_CHECK_INTERVAL = 10 * 60 * 1000; // 10 minutes

// Initialize and ensure storage directory exists
const initializeStorage = (): void => {
  const dataDir = path.join(process.cwd(), 'data');
  
  // Create data directory if it doesn't exist
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  
  // Create memory storage file if it doesn't exist
  if (!fs.existsSync(MEMORY_STORAGE_PATH)) {
    const initialData: SessionMemory = {
      sessions: {},
      globalCache: {},
      persistentStorage: {}
    };
    
    fs.writeFileSync(MEMORY_STORAGE_PATH, JSON.stringify(initialData, null, 2));
  }
};

// Load memory from disk
const loadMemory = (): SessionMemory => {
  try {
    initializeStorage();
    const data = fs.readFileSync(MEMORY_STORAGE_PATH, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Error loading memory:', error);
    
    // Return default structure if loading fails
    return {
      sessions: {},
      globalCache: {},
      persistentStorage: {}
    };
  }
};

// Save memory to disk
const saveMemory = (memory: SessionMemory): void => {
  try {
    fs.writeFileSync(MEMORY_STORAGE_PATH, JSON.stringify(memory, null, 2));
  } catch (error) {
    console.error('Error saving memory:', error);
  }
};

// Generate unique IDs
const generateId = (): string => {
  return crypto.randomBytes(16).toString('hex');
};

// Clean up expired sessions and cache items
const cleanupMemory = (): void => {
  const memory = loadMemory();
  const now = Date.now();
  let modified = false;
  
  // Clean up expired sessions
  Object.keys(memory.sessions).forEach(sessionId => {
    const session = memory.sessions[sessionId];
    if (now - session.lastAccessed > SESSION_TTL) {
      delete memory.sessions[sessionId];
      modified = true;
      console.log(`Cleaned up expired session: ${sessionId}`);
    }
  });
  
  // Clean up expired global cache items
  Object.keys(memory.globalCache).forEach(cacheKey => {
    const cacheItem = memory.globalCache[cacheKey];
    if (cacheItem.expiresAt < now) {
      delete memory.globalCache[cacheKey];
      modified = true;
    }
  });
  
  // Save memory if modified
  if (modified) {
    saveMemory(memory);
  }
};

// Set up periodic memory cleanup
let cleanupInterval: NodeJS.Timeout | null = null;
const startCleanupInterval = (): void => {
  if (!cleanupInterval) {
    cleanupInterval = setInterval(cleanupMemory, MEMORY_CHECK_INTERVAL);
    console.log('Memory cleanup schedule started');
  }
};

// Memory Manager class for session management and caching
export class MemoryManager {
  private memory: SessionMemory;
  
  constructor() {
    this.memory = loadMemory();
    startCleanupInterval();
  }
  
  /**
   * Creates a new research session
   */
  createSession(): string {
    const sessionId = generateId();
    
    this.memory.sessions[sessionId] = {
      id: sessionId,
      created: Date.now(),
      lastAccessed: Date.now(),
      state: {
        completedTasks: [],
        progressData: {},
        pendingQueue: [],
        cache: {}
      }
    };
    
    saveMemory(this.memory);
    return sessionId;
  }
  
  /**
   * Gets a session by ID
   */
  getSession(sessionId: string): SessionData | null {
    const session = this.memory.sessions[sessionId];
    if (session) {
      session.lastAccessed = Date.now();
      saveMemory(this.memory);
      return session;
    }
    return null;
  }
  
  /**
   * Updates a session's state
   */
  updateSession(sessionId: string, updateFn: (session: SessionData) => void): boolean {
    const session = this.memory.sessions[sessionId];
    if (session) {
      updateFn(session);
      session.lastAccessed = Date.now();
      saveMemory(this.memory);
      return true;
    }
    return false;
  }
  
  /**
   * Adds a task to a session's queue
   */
  queueTask(sessionId: string, task: Omit<ResearchTask, 'id' | 'status' | 'createdAt' | 'retryCount'>): string {
    const session = this.memory.sessions[sessionId];
    if (!session) return '';
    
    const taskId = generateId();
    const newTask: ResearchTask = {
      id: taskId,
      status: 'pending',
      createdAt: Date.now(),
      retryCount: 0,
      ...task
    };
    
    session.state.pendingQueue.push(newTask);
    session.lastAccessed = Date.now();
    
    // Sort queue by priority (higher number = higher priority)
    session.state.pendingQueue.sort((a, b) => b.priority - a.priority);
    
    saveMemory(this.memory);
    
    // Non-critical path: Create an entry in the task tree for this queued task
    try {
      const taskName = `${newTask.type}: ${taskId.substring(0, 8)} (queued)`;
      // We mark it as a child of the session
      taskLogger.startTask(taskId, taskName, sessionId);
    } catch (logError) {
      // Error in logging should not affect task processing
      console.error('Error logging task creation:', logError);
    }
    
    return taskId;
  }
  
  /**
   * Gets the next task from the queue that's ready to be processed
   * (all dependencies satisfied)
   */
  getNextTask(sessionId: string): ResearchTask | null {
    const session = this.memory.sessions[sessionId];
    if (!session) return null;
    
    // Find first task with all dependencies satisfied
    const readyTask = session.state.pendingQueue.find(task => {
      if (!task.dependencies || task.dependencies.length === 0) return true;
      
      // Check if all dependencies are completed
      return task.dependencies.every(depId => 
        session.state.completedTasks.some(t => t.id === depId)
      );
    });
    
    if (readyTask) {
      // Remove from pending queue
      session.state.pendingQueue = session.state.pendingQueue.filter(t => t.id !== readyTask.id);
      
      // Mark as in-progress
      readyTask.status = 'in-progress';
      readyTask.startedAt = Date.now();
      
      // Add to current task
      session.state.currentTask = readyTask;
      
      saveMemory(this.memory);
      return readyTask;
    }
    
    return null;
  }
  
  /**
   * Completes a task and saves its result
   */
  completeTask(sessionId: string, taskId: string, result: any): boolean {
    const session = this.memory.sessions[sessionId];
    if (!session) return false;
    
    if (session.state.currentTask?.id === taskId) {
      const task = session.state.currentTask;
      task.status = 'completed';
      task.result = result;
      task.completedAt = Date.now();
      
      // Move to completed tasks
      session.state.completedTasks.push(task);
      session.state.currentTask = undefined;
      
      saveMemory(this.memory);
      return true;
    }
    
    return false;
  }
  
  /**
   * Marks a task as failed and retries if needed
   */
  failTask(sessionId: string, taskId: string, error: any): boolean {
    const session = this.memory.sessions[sessionId];
    if (!session) return false;
    
    if (session.state.currentTask?.id === taskId) {
      const task = session.state.currentTask;
      
      // Check if we should retry
      if (task.retryCount < task.maxRetries) {
        task.retryCount++;
        task.status = 'pending';
        
        // Add back to queue with adjusted priority
        session.state.pendingQueue.push(task);
        session.state.currentTask = undefined;
        
        // Sort queue
        session.state.pendingQueue.sort((a, b) => b.priority - a.priority);
      } else {
        task.status = 'failed';
        session.state.completedTasks.push(task);
        session.state.currentTask = undefined;
      }
      
      saveMemory(this.memory);
      return true;
    }
    
    return false;
  }
  
  /**
   * Saves a checkpoint for the current task
   */
  saveTaskCheckpoint(sessionId: string, taskId: string, checkpointData: any): boolean {
    const session = this.memory.sessions[sessionId];
    if (!session) return false;
    
    if (session.state.currentTask?.id === taskId) {
      const task = session.state.currentTask;
      if (!task.checkpoints) task.checkpoints = [];
      
      const checkpointTimestamp = Date.now();
      
      task.checkpoints.push({
        timestamp: checkpointTimestamp,
        data: checkpointData
      });
      
      saveMemory(this.memory);
      
      // Non-critical path: Log checkpoint in task tree
      try {
        // Create a child task representing the checkpoint
        const checkpointId = `${taskId}_checkpoint_${task.checkpoints.length}`;
        const checkpointName = `Checkpoint ${task.checkpoints.length}`;
        
        // Add checkpoint as a child of the task
        taskLogger.startTask(checkpointId, checkpointName, taskId);
        
        // Checkpoints are complete as soon as they're created
        taskLogger.completeTask(checkpointId);
      } catch (logError) {
        // Error in logging should not affect checkpoint saving
        console.error('Error logging checkpoint:', logError);
      }
      
      return true;
    }
    
    return false;
  }
  
  /**
   * Sets a session-specific cache value
   */
  setSessionCache<T>(
    sessionId: string, 
    key: string, 
    value: T, 
    ttlMilliseconds = CACHE_TTL
  ): void {
    const session = this.memory.sessions[sessionId];
    if (!session) return;
    
    const expiresAt = Date.now() + ttlMilliseconds;
    
    session.state.cache[key] = {
      value,
      timestamp: Date.now(),
      expiresAt
    };
    
    saveMemory(this.memory);
  }
  
  /**
   * Gets a session-specific cached value
   */
  getSessionCache<T>(sessionId: string, key: string): T | null {
    const session = this.memory.sessions[sessionId];
    if (!session) return null;
    
    const cached = session.state.cache[key];
    if (!cached || cached.expiresAt < Date.now()) {
      // Cache miss or expired
      return null;
    }
    
    // Update access time
    session.lastAccessed = Date.now();
    saveMemory(this.memory);
    
    return cached.value as T;
  }
  
  /**
   * Sets a global cache value
   */
  setGlobalCache<T>(
    key: string, 
    value: T, 
    ttlMilliseconds = CACHE_TTL
  ): void {
    const expiresAt = Date.now() + ttlMilliseconds;
    
    this.memory.globalCache[key] = {
      value,
      timestamp: Date.now(),
      expiresAt
    };
    
    saveMemory(this.memory);
  }
  
  /**
   * Gets a global cached value
   */
  getGlobalCache<T>(key: string): T | null {
    const cached = this.memory.globalCache[key];
    if (!cached || cached.expiresAt < Date.now()) {
      // Cache miss or expired
      return null;
    }
    
    return cached.value as T;
  }
  
  /**
   * Stores persistent data
   */
  setPersistentData(key: string, value: any): void {
    this.memory.persistentStorage[key] = {
      value,
      timestamp: Date.now()
    };
    
    saveMemory(this.memory);
  }
  
  /**
   * Retrieves persistent data
   */
  getPersistentData<T>(key: string): T | null {
    const data = this.memory.persistentStorage[key];
    return data ? data.value as T : null;
  }
  
  /**
   * Stores research progress data
   */
  saveProgressData(sessionId: string, key: string, data: any): boolean {
    const session = this.memory.sessions[sessionId];
    if (!session) return false;
    
    session.state.progressData[key] = {
      data,
      timestamp: Date.now()
    };
    
    saveMemory(this.memory);
    return true;
  }
  
  /**
   * Retrieves research progress data
   */
  getProgressData<T>(sessionId: string, key: string): T | null {
    const session = this.memory.sessions[sessionId];
    if (!session) return null;
    
    const progressItem = session.state.progressData[key];
    return progressItem ? progressItem.data as T : null;
  }
  
  /**
   * Get the task tree for a session - non-critical diagnostics method
   */
  getTaskTree(sessionId?: string): string {
    try {
      return taskLogger.generateTaskTree(sessionId);
    } catch (error) {
      console.error('Error generating task tree:', error);
      return 'Error generating task tree - see logs for details';
    }
  }
  
  /**
   * Get stats about tasks - non-critical diagnostics method
   */
  getTaskStats(): Record<string, any> {
    try {
      return taskLogger.getStats();
    } catch (error) {
      console.error('Error getting task stats:', error);
      return {
        error: 'Failed to get task statistics',
        total: 0,
        running: 0,
        completed: 0,
        failed: 0
      };
    }
  }
}

// Singleton instance
export const memoryManager = new MemoryManager();

// Export utility functions
export const utils = {
  generateId,
  cleanupMemory
};