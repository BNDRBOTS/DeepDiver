import { useState, useEffect, useRef } from 'react';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';

// Define the report structure
interface ResearchReport {
  title: string;
  executive_summary: string;
  toc: string[];
  introduction: string;
  sections: {
    title: string;
    content: string;
    subsections?: {
      title: string;
      content: string;
      citations?: string[];
    }[];
    citations?: string[];
  }[];
  conclusion: string;
  references: string[];
  generated_date?: string;
}

// Define the research generation status structure
interface GenerationStatus {
  stage: string;
  progress: number;
  currentTask?: string;
  estimatedTimeRemaining?: number;
  createdContent?: number;
  targetWordCount: number;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  error?: string;
}

// Custom hook for research generation with persistent sessions
export function useResearch() {
  const [report, setReport] = useState<ResearchReport | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generateProgress, setGenerateProgress] = useState(0);
  const [loadingStatus, setLoadingStatus] = useState('Preparing to analyze your research topic...');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [generationStatus, setGenerationStatus] = useState<GenerationStatus | null>(null);
  const statusCheckInterval = useRef<NodeJS.Timeout | null>(null);
  const { toast } = useToast();

  // Clean up interval on unmount
  useEffect(() => {
    return () => {
      if (statusCheckInterval.current) {
        clearInterval(statusCheckInterval.current);
      }
    };
  }, []);

  // Start the research generation process
  const generateReport = async (data: {
    topic: string;
    wordCount: number;
    additionalRequirements?: string;
    includeReferences: boolean;
    // Added fact verification options
    enableFactVerification?: boolean;
    verificationLevel?: 'low' | 'medium' | 'high';
  }) => {
    try {
      setIsGenerating(true);
      setGenerateProgress(0);
      setReport(null);
      setLoadingStatus('Initializing research generation...');
      
      // Fallback loading messages if the server status updates are delayed
      const loadingMessages = [
        'Analyzing topic and gathering research materials...',
        'Creating detailed section outline with key research points...',
        'Conducting deep academic research across multiple sources...',
        'Collecting scholarly references and verifying factual accuracy...',
        'Generating comprehensive executive summary...',
        'Developing detailed introduction with contextual background...',
        'Writing in-depth analysis of main research findings...',
        'Generating technical details and methodology explanations...',
        'Creating data visualization structures and diagrams...',
        'Expanding subsections with comprehensive evidence...',
        'Cross-referencing information for factual consistency...',
        'Organizing research findings into structured sections...',
        'Developing implications and applications of research...',
        'Synthesizing key insights across all research dimensions...',
        'Compiling academic references and verifying citations...',
        'Creating comprehensive conclusion with future directions...',
        'Finalizing document structure and presentation...'
      ];
      
      // Start the research generation process - new session-based approach
      const response = await apiRequest('POST', '/api/generate', data);
      const result = await response.json();
      
      // Check for errors in the response
      if (result.error) {
        throw new Error(result.error);
      }
      
      // Store the session ID and initial status
      setSessionId(result.sessionId);
      setGenerationStatus(result.status);
      
      // Update progress and status based on the initial response
      updateProgressFromStatus(result.status, loadingMessages);
      
      // Set up interval to check status regularly
      if (statusCheckInterval.current) {
        clearInterval(statusCheckInterval.current);
      }
      
      statusCheckInterval.current = setInterval(async () => {
        if (!result.sessionId) return;
        
        try {
          // Poll for status updates
          const statusResponse = await apiRequest('GET', `/api/research-status/${result.sessionId}`);
          const statusResult = await statusResponse.json();
          
          if (statusResult.error) {
            console.error('Status check error:', statusResult.error);
            return;
          }
          
          // Update state with the latest status
          setGenerationStatus(statusResult.status);
          updateProgressFromStatus(statusResult.status, loadingMessages);
          
          // Check if generation is complete
          if (statusResult.status.status === 'completed') {
            // Fetch the completed report
            await fetchCompletedReport(result.sessionId);
            
            // Clear the interval
            if (statusCheckInterval.current) {
              clearInterval(statusCheckInterval.current);
              statusCheckInterval.current = null;
            }
          }
          
          // Check if failed
          if (statusResult.status.status === 'failed') {
            throw new Error(statusResult.status.error || 'Research generation failed');
          }
          
        } catch (statusError) {
          console.error('Error checking research status:', statusError);
          // Don't stop the interval - it might recover
        }
      }, 3000); // Check every 3 seconds
      
    } catch (error: any) {
      console.error('Error generating report:', error);
      setIsGenerating(false);
      
      // Clear status check interval
      if (statusCheckInterval.current) {
        clearInterval(statusCheckInterval.current);
        statusCheckInterval.current = null;
      }
      
      // Check for payment errors specifically
      if (error.status === 402) {
        toast({
          title: 'Payment Required',
          description: 'You need to purchase access to generate research reports.',
          variant: 'destructive',
        });
      } else {
        // Handle regular errors
        const errorMessage = error.message || (error.data && error.data.error) || 'Failed to generate research report. Please try again.';
        toast({
          title: 'Generation Failed',
          description: errorMessage,
          variant: 'destructive',
        });
      }
    }
  };

  // Update progress and loading status based on server status
  const updateProgressFromStatus = (status: GenerationStatus, fallbackMessages: string[]) => {
    if (!status) return;
    
    // Update progress percentage
    setGenerateProgress(status.progress || 0);
    
    // Update loading message based on server status if available
    if (status.currentTask) {
      setLoadingStatus(status.currentTask);
    } else if (status.stage) {
      // If no specific task message, use stage with a fallback message
      const stageIndex = Math.floor((status.progress / 100) * fallbackMessages.length);
      const safeIndex = Math.min(stageIndex, fallbackMessages.length - 1);
      setLoadingStatus(`${capitalizeFirstLetter(status.stage)}: ${fallbackMessages[safeIndex]}`);
    }
    
    // If complete, update accordingly
    if (status.status === 'completed') {
      setGenerateProgress(100);
      setLoadingStatus('Research report generation complete!');
    }
  };

  // Capitalize the first letter of a string
  const capitalizeFirstLetter = (string: string) => {
    return string.charAt(0).toUpperCase() + string.slice(1);
  };

  // Fetch the completed report
  const fetchCompletedReport = async (sid: string) => {
    try {
      // Fetch the completed report
      const reportResponse = await apiRequest('GET', `/api/research-report/${sid}`);
      const reportResult = await reportResponse.json();
      
      if (reportResult.error) {
        throw new Error(reportResult.error);
      }
      
      // Set progress to 100%
      setGenerateProgress(100);
      setLoadingStatus('Report generation complete!');
      
      // Short delay to show 100% completion
      setTimeout(() => {
        setReport(reportResult.content);
        setIsGenerating(false);
      }, 500);
      
    } catch (error) {
      console.error('Error fetching completed report:', error);
      setIsGenerating(false);
      toast({
        title: 'Error Retrieving Report',
        description: 'The report was generated but could not be retrieved. Please try again.',
        variant: 'destructive',
      });
    }
  };

  // Reset the report to start fresh
  const resetReport = () => {
    setReport(null);
    setSessionId(null);
    setGenerationStatus(null);
    setGenerateProgress(0);
    setLoadingStatus('Preparing to analyze your research topic...');
    
    // Clear any ongoing status checks
    if (statusCheckInterval.current) {
      clearInterval(statusCheckInterval.current);
      statusCheckInterval.current = null;
    }
  };

  // Fetch fact verification status for the current session
  const fetchVerificationStatus = async () => {
    if (!sessionId) return null;
    
    try {
      const response = await apiRequest('GET', `/api/verification-status/${sessionId}`);
      const result = await response.json();
      
      if (result.error) {
        console.error('Verification status error:', result.error);
        return null;
      }
      
      return result.verification;
    } catch (error) {
      console.error('Error fetching verification status:', error);
      return null;
    }
  };

  // Return all needed values and functions
  return {
    report,
    isGenerating,
    generateProgress,
    loadingStatus,
    sessionId,
    generationStatus,
    generateReport,
    resetReport,
    fetchVerificationStatus,
  };
}
