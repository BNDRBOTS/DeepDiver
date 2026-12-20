/**
 * Enhanced Research Generator - Extends OpenAI research with fact verification
 * 
 * This module enhances the basic research generation by adding automatic
 * fact verification, source enrichment, and contextual accuracy checks.
 * 
 * Design principles:
 * - Backward compatible: Maintains the same interface as the basic generator
 * - Progressive enhancement: Verification happens in the background
 * - Source attribution: All verified facts include proper citations
 * - Fault tolerance: Failures in verification don't impact the main report
 */

import { ResearchReport, generateResearchReport } from './openai';
import factVerifier from './factVerifier';
import { memoryManager } from './memoryManager';
import { autoSummarizer } from './autoSummarizer';

// Interface for enhanced report with verification data
export interface EnhancedResearchReport extends ResearchReport {
  // Verification summary
  verification?: {
    // Session ID
    sessionId: string;
    
    // Overall status
    status: string;
    
    // Verification progress (0-1)
    progress: number;
    
    // Number of verified facts
    verifiedFacts: number;
    
    // Number of unverified facts
    unverifiedFacts: number;
    
    // Number of partially verified facts
    partialFacts: number;
    
    // Summary of verification results
    summary?: string;
  };
  
  // Enhanced sections with verification status
  enhancedSections?: {
    // Section title
    title: string;
    
    // Verified statements in this section
    verifiedStatements: {
      // Original statement
      statement: string;
      
      // Source information
      sources: {
        url: string;
        title: string;
        confidence: number;
      }[];
    }[];
  }[];
}

// Options for enhanced research generation
export interface EnhancedResearchOptions {
  // Standard research options
  openaiApiKey: string;
  topic: string;
  wordCount: number;
  additionalRequirements?: string;
  includeReferences: boolean;
  
  // Enhanced options
  enableFactVerification?: boolean;
  maxSourcesPerTopic?: number;
  verificationTimeout?: number;
  includeSources?: boolean;
  verificationLevel?: 'low' | 'medium' | 'high';
  allowedDomains?: string[];
}

// Default options for enhanced research
const DEFAULT_ENHANCED_OPTIONS = {
  enableFactVerification: true,
  maxSourcesPerTopic: 3,
  verificationTimeout: 30000, // 30 seconds
  includeSources: true,
  verificationLevel: 'medium',
};

/**
 * Generate an enhanced research report with fact verification
 * 
 * @param options Enhanced research options
 * @returns Promise resolving to enhanced research report
 */
export async function generateEnhancedResearch(
  options: EnhancedResearchOptions
): Promise<EnhancedResearchReport> {
  // Extract enhanced options
  const {
    enableFactVerification = true,
    maxSourcesPerTopic = 3,
    verificationTimeout = 30000,
    includeSources = true,
    verificationLevel = 'medium',
    allowedDomains,
    ...standardOptions
  } = options;
  
  // First, generate the standard research report
  console.log("Generating standard research report...");
  const standardReport = await generateResearchReport(standardOptions);
  
  // If fact verification is disabled, return the standard report
  if (!enableFactVerification) {
    return {
      ...standardReport,
      verification: {
        sessionId: '',
        status: 'disabled',
        progress: 0,
        verifiedFacts: 0,
        unverifiedFacts: 0,
        partialFacts: 0
      }
    };
  }
  
  try {
    // Initialize verification session with configuration based on verificationLevel
    console.log("Initializing fact verification process...");
    const sessionId = factVerifier.initVerificationSession({
      maxSourcesPerTopic: maxSourcesPerTopic,
      timeLimit: verificationTimeout,
      includeSourceMetadata: true,
      runInBackground: true,
      allowedDomains
    });
    
    // Extract content for verification
    // This uses a combination of the executive summary, introduction, and sections
    const contentForVerification = [
      standardReport.executive_summary,
      standardReport.introduction,
      ...standardReport.sections.map(section => section.content),
      ...standardReport.sections.flatMap(section => 
        section.subsections?.map(sub => sub.content) || []
      )
    ].join("\n\n");
    
    // Queue topics for verification
    console.log("Extracting and queueing topics for verification...");
    const topics = factVerifier.extractAndQueueTopics(sessionId, contentForVerification);
    console.log(`Queued ${topics.length} topics for verification`);
    
    // Create an enhanced version of the report that we'll return immediately
    // Verification will continue in the background
    const enhancedReport: EnhancedResearchReport = {
      ...standardReport,
      verification: {
        sessionId,
        status: 'in-progress',
        progress: 0,
        verifiedFacts: 0,
        unverifiedFacts: 0,
        partialFacts: 0
      }
    };
    
    // Store the report and session ID in memory for later retrieval
    memoryManager.setPersistentData(`enhanced_report_${sessionId}`, enhancedReport);
    
    // Start a background process to update the report as verification progresses
    // This is non-blocking and will continue after this function returns
    (async () => {
      try {
        // We'll check the verification status every few seconds
        // and update the stored report
        let complete = false;
        let checks = 0;
        const maxChecks = 10; // Limit the number of checks
        
        while (!complete && checks < maxChecks) {
          // Wait a few seconds before checking
          await new Promise(resolve => setTimeout(resolve, 5000));
          
          // Get current verification results
          const { results, status, progress } = factVerifier.getVerificationResults(sessionId);
          
          // Count results by status
          const counts = {
            verified: 0,
            partial: 0,
            unverified: 0,
            error: 0
          };
          
          Object.values(results).forEach(result => {
            counts[result.status as keyof typeof counts]++;
          });
          
          // Get the stored report
          const storedReport = memoryManager.getPersistentData<EnhancedResearchReport>(`enhanced_report_${sessionId}`);
          if (storedReport) {
            // Update verification status
            storedReport.verification = {
              sessionId,
              status,
              progress,
              verifiedFacts: counts.verified,
              partialFacts: counts.partial,
              unverifiedFacts: counts.unverified + counts.error
            };
            
            // If verification is complete, add a summary
            if (status === 'completed' || progress >= 0.9) {
              storedReport.verification.summary = factVerifier.summarizeVerificationResults(sessionId);
              complete = true;
            }
            
            // Store the updated report
            memoryManager.setPersistentData(`enhanced_report_${sessionId}`, storedReport);
          }
          
          // Increment check counter
          checks++;
          
          // If verification is complete, stop checking
          if (status === 'completed' || progress >= 0.9) {
            complete = true;
          }
        }
        
        console.log(`Background fact verification completed for session ${sessionId}`);
      } catch (error) {
        console.error("Error in background verification process:", error);
      }
    })();
    
    // Return the initial enhanced report immediately
    // The background process will continue updating it
    return enhancedReport;
  } catch (error) {
    console.error("Error enhancing research with fact verification:", error);
    
    // If verification fails, fall back to the standard report
    return {
      ...standardReport,
      verification: {
        sessionId: '',
        status: 'error',
        progress: 0,
        verifiedFacts: 0,
        unverifiedFacts: 0,
        partialFacts: 0,
        summary: `Fact verification failed: ${error.message}`
      }
    };
  }
}

/**
 * Get the latest version of an enhanced report
 * 
 * @param sessionId Verification session ID
 * @returns Latest version of the enhanced report, or null if not found
 */
export function getEnhancedReport(sessionId: string): EnhancedResearchReport | null {
  return memoryManager.getPersistentData<EnhancedResearchReport>(`enhanced_report_${sessionId}`);
}

/**
 * Update references in a report with verified sources
 * 
 * @param report Research report
 * @param sessionId Verification session ID
 * @returns Updated report with enhanced references
 */
export function enhanceReferencesWithVerifiedSources(
  report: ResearchReport,
  sessionId: string
): ResearchReport {
  try {
    // Get verification results
    const { results } = factVerifier.getVerificationResults(sessionId);
    
    // Get verified sources
    const verifiedSources = Object.values(results)
      .filter(result => result.status === 'verified' || result.status === 'partial')
      .flatMap(result => result.sources);
    
    // No verified sources, return original report
    if (verifiedSources.length === 0) {
      return report;
    }
    
    // Format sources as citations
    const sourceCitations = verifiedSources.map(source => 
      factVerifier.formatSourceCitation(source)
    );
    
    // Add verified sources to references
    const updatedReferences = [
      ...report.references,
      ...sourceCitations
    ];
    
    // Remove duplicates
    const uniqueReferences = [...new Set(updatedReferences)];
    
    // Return updated report
    return {
      ...report,
      references: uniqueReferences
    };
  } catch (error) {
    console.error("Error enhancing references with verified sources:", error);
    return report;
  }
}

// Export enhanced research generator functions
export default {
  generateEnhancedResearch,
  getEnhancedReport,
  enhanceReferencesWithVerifiedSources
};