/**
 * AutoSummarizer - Creates concise summaries of complex outputs
 * 
 * This module provides automatic summarization capability with fault tolerance
 * and fallbacks for error cases. It works with various data types and formats
 * without any external API dependencies.
 * 
 * Design principles:
 * - Every operation is wrapped in try/catch blocks
 * - All failures provide meaningful fallback values
 * - No external dependencies or API calls
 * - Configurable depth and format options
 */

export interface SummarizerOptions {
  /** Maximum length for summaries */
  maxLength?: number;
  /** Output format */
  format?: 'text' | 'json';
  /** Whether to include metadata information */
  includeMetadata?: boolean;
  /** Maximum depth for nested objects */
  maxDepth?: number;
}

export class AutoSummarizer {
  private defaultOptions: SummarizerOptions;
  
  constructor(options: SummarizerOptions = {}) {
    this.defaultOptions = {
      maxLength: 200,
      format: 'text',
      includeMetadata: true,
      maxDepth: 3,
      ...options
    };
  }
  
  /**
   * Summarize any data to a concise representation
   * @param data Data to summarize
   * @param options Summarization options
   */
  summarize(data: any, options: SummarizerOptions = {}): string {
    try {
      // Merge with default options
      const {
        maxLength = this.defaultOptions.maxLength,
        format = this.defaultOptions.format,
        includeMetadata = this.defaultOptions.includeMetadata,
        maxDepth = this.defaultOptions.maxDepth
      } = options;
      
      // Handle null/undefined values
      if (data === null || data === undefined) {
        return "[No data available]";
      }
      
      // Handle different data types
      if (typeof data === 'string') {
        return this._summarizeText(data, maxLength as number);
      }
      
      if (Array.isArray(data)) {
        return this._summarizeArray(data, maxLength as number, maxDepth as number);
      }
      
      if (typeof data === 'object') {
        return this._summarizeObject(
          data, 
          maxLength as number, 
          format as 'text' | 'json', 
          includeMetadata as boolean,
          maxDepth as number
        );
      }
      
      // Default for primitive types (number, boolean, etc.)
      return String(data);
    } catch (error) {
      // Safe fallback value
      console.error("[AutoSummarizer] Error in summarization:", error);
      return "[Error during summarization - See logs for details]";
    }
  }
  
  /**
   * Summarize text content
   * @private
   */
  private _summarizeText(text: string, maxLength: number): string {
    try {
      // If already within limits, return as is
      if (text.length <= maxLength) {
        return text;
      }
      
      // Simple truncation with ellipsis
      return text.substring(0, maxLength - 3) + '...';
    } catch (error) {
      // Safe fallback
      console.error("[AutoSummarizer] Error summarizing text:", error);
      return "[Text summarization error]";
    }
  }
  
  /**
   * Summarize an array
   * @private
   */
  private _summarizeArray(arr: any[], maxLength: number, maxDepth: number): string {
    try {
      const itemCount = arr.length;
      
      // Handle empty arrays
      if (itemCount === 0) {
        return "[]";
      }
      
      // Handle depth limit
      if (maxDepth <= 0) {
        return `[Array with ${itemCount} items]`;
      }
      
      // For small arrays, represent each item directly
      if (itemCount <= 3) {
        const items = arr.map(item => 
          this.summarize(item, { 
            maxLength: Math.min(30, maxLength),
            maxDepth: maxDepth - 1
          })
        );
        return `[${items.join(', ')}]`;
      }
      
      // For larger arrays, show first item and count
      return `[${this.summarize(arr[0], { 
        maxLength: Math.min(20, maxLength),
        maxDepth: maxDepth - 1 
      })}, ... +${itemCount - 1} more items]`;
    } catch (error) {
      // Safe fallback
      console.error("[AutoSummarizer] Error summarizing array:", error);
      return `[Array with ${arr?.length || 'unknown'} items]`;
    }
  }
  
  /**
   * Summarize an object
   * @private
   */
  private _summarizeObject(
    obj: Record<string, any>, 
    maxLength: number, 
    format: 'text' | 'json',
    includeMetadata: boolean,
    maxDepth: number
  ): string {
    try {
      // Handle depth limit
      if (maxDepth <= 0) {
        return `{Object with ${Object.keys(obj).length} properties}`;
      }
      
      // Special handling for objects with title/name properties
      if (obj.title || obj.name) {
        return this._summarizeNamedObject(obj, maxLength);
      }
      
      const keys = Object.keys(obj);
      
      // Handle empty objects
      if (keys.length === 0) {
        return "{}";
      }
      
      if (format === 'json') {
        // Create a simplified version with abbreviated content
        const simplified: Record<string, any> = {};
        
        for (const key of keys) {
          const value = obj[key];
          
          // String truncation
          if (typeof value === 'string' && value.length > 30) {
            simplified[key] = value.substring(0, 27) + '...';
          } 
          // Array count
          else if (Array.isArray(value)) {
            simplified[key] = `[${value.length} items]`;
          } 
          // Object summary
          else if (typeof value === 'object' && value !== null) {
            if (maxDepth > 1) {
              simplified[key] = this._summarizeObject(
                value, 
                Math.max(30, maxLength / 2), 
                format, 
                false, 
                maxDepth - 1
              );
            } else {
              simplified[key] = `{${Object.keys(value).length} properties}`;
            }
          } 
          // Pass through other values
          else {
            simplified[key] = value;
          }
        }
        
        // Add metadata if enabled
        if (includeMetadata) {
          simplified['__meta'] = {
            objectType: obj.constructor?.name || 'Object',
            propertyCount: keys.length
          };
        }
        
        return JSON.stringify(simplified, null, 2);
      } else {
        // Text format - more compact
        if (keys.length <= 3) {
          const props = keys.map(k => {
            const val = this.summarize(obj[k], { 
              maxLength: Math.min(20, maxLength / keys.length),
              maxDepth: maxDepth - 1
            });
            return `${k}: ${val}`;
          });
          return `{ ${props.join(', ')} }`;
        }
        
        // For larger objects, just show first property and count
        return `{ ${keys[0]}: ${this.summarize(
          obj[keys[0]], 
          { 
            maxLength: Math.min(20, maxLength / 2),
            maxDepth: maxDepth - 1
          }
        )}, ... +${keys.length - 1} more properties }`;
      }
    } catch (error) {
      // Safe fallback
      console.error("[AutoSummarizer] Error summarizing object:", error);
      return `{Object with ${Object.keys(obj || {}).length || 'unknown'} properties}`;
    }
  }
  
  /**
   * Summarize an object with a title or name property
   * @private
   */
  private _summarizeNamedObject(obj: Record<string, any>, maxLength: number): string {
    try {
      // Extract key properties
      const title = obj.title || obj.name || '[Unnamed]';
      const type = obj.type || '';
      const status = obj.status ? ` (${obj.status})` : '';
      
      // Format based on available properties
      if (type) {
        return `${type}: "${this._summarizeText(title, maxLength - type.length - 5)}"${status}`;
      }
      
      return `"${this._summarizeText(title, maxLength - 5)}"${status}`;
    } catch (error) {
      // Safe fallback
      console.error("[AutoSummarizer] Error summarizing named object:", error);
      return "[Named object]";
    }
  }
}

// Export a singleton instance for global usage
export const autoSummarizer = new AutoSummarizer();