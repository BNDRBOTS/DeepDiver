/**
 * Fact Verification Module - Enhance research reports with verified web data
 * 
 * This module provides automatic fact verification by leveraging the scraper
 * to validate, enrich, and cite information in research reports.
 * 
 * Design principles:
 * - Non-blocking: Verification runs in parallel and doesn't block report generation
 * - Fault-tolerant: Failures in verification don't impact the main report
 * - Progressive enhancement: Results are incorporated as they become available
 * - Source attribution: All verified facts include proper attribution
 */

import { v4 as uuidv4 } from 'uuid';
import scraper from './scraper';
import { ScrapingResult, ScraperConfig } from './scraper/types';
import { autoSummarizer } from './autoSummarizer';
import { memoryManager } from './memoryManager';

// Configuration for fact verification
export interface FactVerificationConfig {
  // Max number of sources to check per topic
  maxSourcesPerTopic?: number;
  
  // Whether to include source metadata in results
  includeSourceMetadata?: boolean;
  
  // Time limit for verification (in ms)
  timeLimit?: number;
  
  // Search terms to exclude
  excludeTerms?: string[];
  
  // Only use domains from this list (if provided)
  allowedDomains?: string[];
  
  // Whether to run verification in the background
  runInBackground?: boolean;
}

// Default configuration
const DEFAULT_VERIFICATION_CONFIG: FactVerificationConfig = {
  maxSourcesPerTopic: 3,
  includeSourceMetadata: true,
  timeLimit: 30000, // 30 seconds
  runInBackground: true
};

// Result from verification
export interface VerificationResult {
  // The original topic or claim that was verified
  topic: string;
  
  // List of sources that verify the topic
  sources: {
    // URL of the source
    url: string;
    
    // Title of the page
    title: string;
    
    // Relevant excerpt
    excerpt: string;
    
    // Confidence level (0-1)
    confidence: number;
    
    // Source metadata
    metadata?: {
      // Publication date
      date?: string;
      
      // Source type (academic, news, etc.)
      type?: string;
      
      // Author information
      author?: string;
      
      // Publisher or organization
      publisher?: string;
    };
  }[];
  
  // Status of verification
  status: 'verified' | 'partial' | 'unverified' | 'error';
  
  // Overall confidence score (0-1)
  confidence: number;
  
  // Timestamp of verification
  timestamp: number;
  
  // Session ID for tracking
  sessionId: string;
}

// Store for verification sessions
interface VerificationSession {
  id: string;
  topics: string[];
  results: Record<string, VerificationResult>;
  startTime: number;
  config: FactVerificationConfig;
  status: 'pending' | 'in-progress' | 'completed' | 'error';
}

// Cache of verification sessions
const verificationSessions = new Map<string, VerificationSession>();

/**
 * Extract key topics from research content for verification
 * 
 * @param content Content to extract topics from
 * @returns Array of key topics
 */
function extractTopicsForVerification(content: string): string[] {
  // In a production system, this would use NLP
  // For now, we'll use a simple approach based on sentences with facts
  
  // Find sentences that appear to contain factual claims
  // Look for sentences with numbers, dates, statistics, or citations
  const factPatterns = [
    /[0-9]+%/i, // Percentages
    /in [0-9]{4}/i, // Years
    /according to/i, // Citations
    /study (shows|found|suggests)/i, // Research references
    /published/i, // Publication references
    /(increased|decreased) by/i, // Changes
    /estimated/i, // Estimates
  ];
  
  // Split into sentences and filter for potential facts
  const sentences = content.split(/[.!?]/).filter(s => s.trim().length > 30);
  const factualSentences = sentences.filter(sentence => 
    factPatterns.some(pattern => pattern.test(sentence))
  );
  
  // Limit to a reasonable number of topics
  return factualSentences.slice(0, 10).map(s => s.trim());
}

/**
 * Generate search queries for a topic
 * 
 * @param topic Topic to generate queries for
 * @returns Array of search queries
 */
function generateSearchQueries(topic: string): string[] {
  // This would be more sophisticated in production
  // For now, we'll just use the topic directly and a few variations
  
  // Clean up the topic - remove any citations
  const cleanTopic = topic.replace(/\([^)]*\)/g, '').trim();
  
  // Extract key phrases (simple approach)
  const words = cleanTopic.split(/\s+/);
  
  // For short topics, just use the topic itself
  if (words.length <= 7) {
    return [cleanTopic];
  }
  
  // For longer topics, create variations
  const firstHalf = words.slice(0, Math.floor(words.length / 2)).join(' ');
  const secondHalf = words.slice(Math.floor(words.length / 2)).join(' ');
  
  return [
    cleanTopic,
    firstHalf,
    // Only add second half if it's meaningful
    secondHalf.length > 15 ? secondHalf : ''
  ].filter(q => q.length > 0);
}

/**
 * Verify facts by searching the web
 * 
 * @param sessionId Session ID
 * @param topic Topic or claim to verify
 * @param config Verification configuration
 * @returns Promise resolving to verification result
 */
async function verifyFact(
  sessionId: string,
  topic: string,
  config: FactVerificationConfig = DEFAULT_VERIFICATION_CONFIG
): Promise<VerificationResult> {
  const startTime = Date.now();
  const taskId = `verify-fact-${uuidv4().slice(0, 8)}`;
  
  // Default result (pessimistic)
  let result: VerificationResult = {
    topic,
    sources: [],
    status: 'unverified',
    confidence: 0,
    timestamp: startTime,
    sessionId
  };
  
  try {
    // Generate search queries for this topic
    const queries = generateSearchQueries(topic);
    
    // Track all sources we find
    const sources: VerificationResult['sources'] = [];
    
    // For each query, try to find sources
    for (const query of queries) {
      if (sources.length >= (config.maxSourcesPerTopic || 3)) {
        break; // We have enough sources
      }
      
      try {
        // Create temporary session for scraping
        const scrapingSessionId = scraper.initSession();
        
        // Queue search operation (this would connect to real search APIs in production)
        // For now, we'll just hardcode a simulated search to Wikipedia or other educational sites
        // In production, this would call a search API and get real results
        
        // Determine domains to check based on query
        // In a real implementation, these would come from search results
        const potentialDomains = [
          'en.wikipedia.org',
          'www.britannica.com',
          'www.sciencedirect.com',
          'www.jstor.org',
          'www.ncbi.nlm.nih.gov'
        ].filter(domain => {
          // Filter domains if allowedDomains is specified
          if (config.allowedDomains && config.allowedDomains.length > 0) {
            return config.allowedDomains.some(allowed => domain.includes(allowed));
          }
          return true;
        });
        
        // Create URLs to check - this simulates search results
        // In production, this would use real search results
        const urlsToCheck = potentialDomains.slice(0, 2).map(domain => {
          // Convert query to URL-friendly format
          const urlQuery = encodeURIComponent(query.toLowerCase().replace(/\s+/g, '_'));
          return `https://${domain}/wiki/${urlQuery}`;
        });
        
        // Scrape each potential URL
        for (const url of urlsToCheck) {
          try {
            // Queue scraping task
            const scraperConfig: ScraperConfig = {
              timeout: 15000,
              waitForJs: true,
              extractMetadata: true
            };
            
            const taskId = scraper.queueScrapingTask(scrapingSessionId, url, scraperConfig);
            
            // Process the tasks
            await scraper.processAllTasks(scrapingSessionId);
            
            // Get results
            const progress = scraper.getSessionProgress(scrapingSessionId);
            if (progress && progress.results && progress.results.scraping) {
              const scrapingResult = progress.results.scraping[taskId];
              
              if (scrapingResult && !scrapingResult.error) {
                // Extract relevant content
                const { title, text, metadata } = scrapingResult;
                
                // Look for content that matches the topic
                const confidence = calculateContentRelevance(text, topic);
                
                // If confidence is high enough, add as a source
                if (confidence > 0.4) {
                  // Extract a relevant excerpt
                  const excerpt = findRelevantExcerpt(text, topic);
                  
                  // Add to sources
                  sources.push({
                    url,
                    title,
                    excerpt,
                    confidence,
                    metadata: config.includeSourceMetadata ? {
                      date: extractPublicationDate(metadata),
                      type: determineSourceType(url, metadata),
                      publisher: extractPublisher(metadata)
                    } : undefined
                  });
                  
                  // If we have enough sources, stop searching
                  if (sources.length >= (config.maxSourcesPerTopic || 3)) {
                    break;
                  }
                }
              }
            }
          } catch (urlError) {
            // Individual URL errors don't stop the whole verification
            console.error(`Error scraping ${url} for fact verification:`, urlError);
          }
        }
      } catch (queryError) {
        // Individual query errors don't stop the whole verification
        console.error(`Error processing query "${query}" for fact verification:`, queryError);
      }
    }
    
    // Update the result with sources
    result.sources = sources;
    
    // Determine overall status based on sources
    if (sources.length > 0) {
      // Calculate average confidence
      const avgConfidence = sources.reduce((sum, src) => sum + src.confidence, 0) / sources.length;
      result.confidence = avgConfidence;
      
      // Determine status based on confidence and number of sources
      if (avgConfidence > 0.7 && sources.length >= 2) {
        result.status = 'verified';
      } else if (avgConfidence > 0.5 || sources.length >= 1) {
        result.status = 'partial';
      }
    }
    
    // Save result to session
    const session = verificationSessions.get(sessionId);
    if (session) {
      session.results[topic] = result;
    }
    
    return result;
  } catch (error) {
    console.error(`Error verifying fact "${topic}":`, error);
    
    // Update status to error
    result.status = 'error';
    
    return result;
  } finally {
    // Ensure the session is updated
    const session = verificationSessions.get(sessionId);
    if (session) {
      // Check if all topics are processed
      const allProcessed = session.topics.every(t => t in session.results);
      if (allProcessed) {
        session.status = 'completed';
      }
    }
  }
}

/**
 * Calculate the relevance of content to a topic
 * 
 * @param content Text content
 * @param topic Topic to check relevance for
 * @returns Confidence score (0-1)
 */
function calculateContentRelevance(content: string, topic: string): number {
  // In production, this would use more sophisticated NLP techniques
  // For now, we'll use a simple keyword matching approach
  
  // Clean and normalize text
  const normalizedContent = content.toLowerCase();
  const normalizedTopic = topic.toLowerCase();
  
  // Extract key terms from topic (simple approach)
  const topicTerms = normalizedTopic
    .split(/\s+/)
    .filter(term => term.length > 3) // Only consider significant words
    .map(term => term.replace(/[.,;:?!()]/g, '')); // Remove punctuation
  
  // Count term occurrences
  let termMatches = 0;
  for (const term of topicTerms) {
    // Count occurrences
    const regex = new RegExp(`\\b${term}\\b`, 'g');
    const matches = (normalizedContent.match(regex) || []).length;
    
    if (matches > 0) {
      termMatches++;
    }
  }
  
  // Calculate base confidence from term matches
  const baseConfidence = topicTerms.length > 0 
    ? termMatches / topicTerms.length 
    : 0;
  
  // Check for longer phrases
  const phraseBoost = checkPhraseMatches(normalizedContent, normalizedTopic);
  
  // Combine scores with phrase matches weighted higher
  return Math.min(0.95, baseConfidence * 0.7 + phraseBoost * 0.3);
}

/**
 * Check for phrase matches between content and topic
 * 
 * @param content Normalized content
 * @param topic Normalized topic
 * @returns Phrase match score (0-1)
 */
function checkPhraseMatches(content: string, topic: string): number {
  // For phrases of 3 or more words, check if they appear in the content
  const phrases = [];
  const words = topic.split(/\s+/);
  
  // Generate phrases of length 3+
  for (let length = 3; length <= Math.min(words.length, 6); length++) {
    for (let i = 0; i <= words.length - length; i++) {
      phrases.push(words.slice(i, i + length).join(' '));
    }
  }
  
  // Check each phrase
  let matches = 0;
  for (const phrase of phrases) {
    if (content.includes(phrase)) {
      matches++;
    }
  }
  
  return phrases.length > 0 ? matches / phrases.length : 0;
}

/**
 * Find a relevant excerpt from content for a topic
 * 
 * @param content Full content
 * @param topic Topic to find excerpt for
 * @returns Most relevant excerpt
 */
function findRelevantExcerpt(content: string, topic: string): string {
  // In production, this would use more sophisticated techniques
  // For now, we'll use a simple paragraph matching approach
  
  // Split content into paragraphs
  const paragraphs = content.split(/\n\n+/).filter(p => p.trim().length > 40);
  
  // If no substantial paragraphs, return a default excerpt
  if (paragraphs.length === 0) {
    return content.substring(0, 200) + '...';
  }
  
  // Extract key terms from topic
  const topicTerms = topic.toLowerCase()
    .split(/\s+/)
    .filter(term => term.length > 3)
    .map(term => term.replace(/[.,;:?!()]/g, ''));
  
  // Score each paragraph based on term matches
  const paragraphScores = paragraphs.map(paragraph => {
    const normalizedParagraph = paragraph.toLowerCase();
    
    // Count term occurrences
    let termMatches = 0;
    for (const term of topicTerms) {
      const regex = new RegExp(`\\b${term}\\b`, 'g');
      const matches = (normalizedParagraph.match(regex) || []).length;
      termMatches += matches;
    }
    
    return {
      paragraph,
      score: termMatches
    };
  });
  
  // Sort by score
  paragraphScores.sort((a, b) => b.score - a.score);
  
  // Return highest scoring paragraph, or the first paragraph if no good matches
  const bestParagraph = paragraphScores[0].score > 0 
    ? paragraphScores[0].paragraph
    : paragraphs[0];
  
  // Truncate if too long
  return bestParagraph.length > 300
    ? bestParagraph.substring(0, 300) + '...'
    : bestParagraph;
}

/**
 * Extract publication date from metadata
 * 
 * @param metadata Page metadata
 * @returns Publication date or undefined
 */
function extractPublicationDate(metadata: any): string | undefined {
  // Check various metadata fields for date information
  if (!metadata) return undefined;
  
  // Try common meta tags
  if (metadata.meta) {
    // Check various date metadata formats
    const dateTags = [
      'article:published_time',
      'publication_date',
      'date',
      'dc.date',
      'og:published_time'
    ];
    
    for (const tag of dateTags) {
      if (metadata.meta[tag]) {
        return metadata.meta[tag];
      }
    }
  }
  
  return undefined;
}

/**
 * Determine the type of source
 * 
 * @param url Source URL
 * @param metadata Page metadata
 * @returns Source type
 */
function determineSourceType(url: string, metadata: any): string {
  // Based on the URL and metadata, determine the type of source
  
  // Check domain patterns
  if (/wikipedia\.org/.test(url)) {
    return 'encyclopedia';
  } else if (/\.edu\//.test(url)) {
    return 'academic';
  } else if (/\.gov\//.test(url)) {
    return 'government';
  } else if (/\.org\//.test(url)) {
    return 'organization';
  } else if (/sciencedirect|springer|nature|jstor|pubmed|ncbi\.nlm\.nih\.gov/.test(url)) {
    return 'scientific';
  } else if (/news|cnn|bbc|reuters|nytimes|washingtonpost/.test(url)) {
    return 'news';
  }
  
  // Check metadata
  if (metadata && metadata.meta) {
    if (metadata.meta['og:type'] === 'article') {
      return 'article';
    }
  }
  
  return 'website';
}

/**
 * Extract publisher information from metadata
 * 
 * @param metadata Page metadata
 * @returns Publisher or undefined
 */
function extractPublisher(metadata: any): string | undefined {
  // Extract publisher information from metadata
  if (!metadata) return undefined;
  
  // Check various metadata fields
  if (metadata.meta) {
    // Check common publisher meta tags
    const publisherTags = [
      'og:site_name',
      'publisher',
      'dc.publisher',
      'application-name'
    ];
    
    for (const tag of publisherTags) {
      if (metadata.meta[tag]) {
        return metadata.meta[tag];
      }
    }
  }
  
  return undefined;
}

/**
 * Initialize a new verification session
 * 
 * @param config Verification configuration
 * @returns Session ID
 */
export function initVerificationSession(
  config: FactVerificationConfig = DEFAULT_VERIFICATION_CONFIG
): string {
  const sessionId = uuidv4();
  
  // Create a new session
  verificationSessions.set(sessionId, {
    id: sessionId,
    topics: [],
    results: {},
    startTime: Date.now(),
    config: { ...DEFAULT_VERIFICATION_CONFIG, ...config },
    status: 'pending'
  });
  
  return sessionId;
}

/**
 * Queue topics for verification
 * 
 * @param sessionId Session ID
 * @param topics Topics to verify
 * @returns Array of queued topics
 */
export function queueTopicsForVerification(
  sessionId: string,
  topics: string[]
): string[] {
  const session = verificationSessions.get(sessionId);
  if (!session) {
    throw new Error(`Verification session ${sessionId} not found`);
  }
  
  // Add topics to session
  session.topics.push(...topics);
  
  // If session is pending, start processing
  if (session.status === 'pending') {
    session.status = 'in-progress';
    
    // Start processing topics in the background if configured
    if (session.config.runInBackground) {
      processTopicsInBackground(sessionId);
    }
  }
  
  return topics;
}

/**
 * Process verification topics in the background
 * 
 * @param sessionId Session ID
 */
async function processTopicsInBackground(sessionId: string): Promise<void> {
  const session = verificationSessions.get(sessionId);
  if (!session) return;
  
  try {
    // Process each topic that doesn't have a result yet
    const topicsToProcess = session.topics.filter(topic => !(topic in session.results));
    
    // Process topics concurrently with a limit
    const concurrencyLimit = 2; // Process 2 topics at a time
    for (let i = 0; i < topicsToProcess.length; i += concurrencyLimit) {
      const batch = topicsToProcess.slice(i, i + concurrencyLimit);
      
      // Process this batch concurrently
      await Promise.all(
        batch.map(topic => verifyFact(sessionId, topic, session.config))
      );
    }
  } catch (error) {
    console.error(`Error processing verification topics for session ${sessionId}:`, error);
    
    // Mark session as error
    session.status = 'error';
  }
}

/**
 * Extract key topics from content and queue them for verification
 * 
 * @param sessionId Session ID
 * @param content Content to extract topics from
 * @returns Array of queued topics
 */
export function extractAndQueueTopics(
  sessionId: string,
  content: string
): string[] {
  const topics = extractTopicsForVerification(content);
  return queueTopicsForVerification(sessionId, topics);
}

/**
 * Get verification results for a session
 * 
 * @param sessionId Session ID
 * @returns Object containing results and status
 */
export function getVerificationResults(sessionId: string): {
  results: Record<string, VerificationResult>;
  status: string;
  progress: number;
} {
  const session = verificationSessions.get(sessionId);
  if (!session) {
    throw new Error(`Verification session ${sessionId} not found`);
  }
  
  // Calculate progress
  const totalTopics = session.topics.length;
  const processedTopics = Object.keys(session.results).length;
  const progress = totalTopics > 0 ? processedTopics / totalTopics : 0;
  
  return {
    results: session.results,
    status: session.status,
    progress
  };
}

/**
 * Create citation for a verified source
 * 
 * @param source Verification source
 * @returns Formatted citation
 */
export function formatSourceCitation(source: VerificationResult['sources'][0]): string {
  // Format the source as a citation
  let citation = `"${source.title}"`;
  
  // Add publisher if available
  if (source.metadata?.publisher) {
    citation += `, ${source.metadata.publisher}`;
  }
  
  // Add date if available
  if (source.metadata?.date) {
    // Try to format the date nicely
    try {
      const date = new Date(source.metadata.date);
      citation += `, ${date.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`;
    } catch (e) {
      // Just use the raw date if parsing fails
      citation += `, ${source.metadata.date}`;
    }
  }
  
  // Add URL
  citation += `. Retrieved from ${source.url}`;
  
  return citation;
}

/**
 * Summarize verification results
 * 
 * @param sessionId Session ID
 * @returns Summary of verification results
 */
export function summarizeVerificationResults(sessionId: string): string {
  const { results, status } = getVerificationResults(sessionId);
  
  // If no results, return empty string
  if (Object.keys(results).length === 0) {
    return '';
  }
  
  // Count verification statuses
  const counts = {
    verified: 0,
    partial: 0,
    unverified: 0,
    error: 0
  };
  
  for (const result of Object.values(results)) {
    counts[result.status as keyof typeof counts]++;
  }
  
  // Create summary
  let summary = `Fact verification summary: `;
  summary += `${counts.verified} verified, ${counts.partial} partially verified, `;
  summary += `${counts.unverified} unverified, ${counts.error} errors.\n\n`;
  
  // Add details for verified facts
  const verifiedResults = Object.values(results)
    .filter(r => r.status === 'verified')
    .sort((a, b) => b.confidence - a.confidence);
  
  if (verifiedResults.length > 0) {
    summary += `Top verified facts:\n`;
    for (let i = 0; i < Math.min(3, verifiedResults.length); i++) {
      const result = verifiedResults[i];
      summary += `- "${result.topic}"\n`;
      summary += `  Source: ${result.sources[0]?.title} (${result.sources[0]?.url})\n`;
    }
  }
  
  return summary;
}

// Exported factVerifier object with public methods
const factVerifier = {
  initVerificationSession,
  queueTopicsForVerification,
  extractAndQueueTopics,
  getVerificationResults,
  formatSourceCitation,
  summarizeVerificationResults
};

export default factVerifier;