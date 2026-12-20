import { formatDistanceToNow } from 'date-fns';
import VerificationStatusIndicator from './VerificationStatusIndicator';

// Generation status interface from useResearch.ts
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

interface LoadingSectionProps {
  progress: number;
  status: string;
  generationStatus?: GenerationStatus | null;
  sessionId: string | null;
  fetchVerificationStatus: () => Promise<any>;
}

export default function LoadingSection({ 
  progress, 
  status, 
  generationStatus,
  sessionId,
  fetchVerificationStatus
}: LoadingSectionProps) {
  // Format time remaining in human-readable format
  const formatTimeRemaining = (seconds?: number): string => {
    if (!seconds) return 'calculating...';
    
    if (seconds < 60) {
      return `${seconds} seconds`;
    } else if (seconds < 3600) {
      return `${Math.ceil(seconds / 60)} minutes`;
    } else {
      const hours = Math.floor(seconds / 3600);
      const remainingMinutes = Math.ceil((seconds % 3600) / 60);
      return `${hours} hour${hours > 1 ? 's' : ''} ${remainingMinutes} minute${remainingMinutes > 1 ? 's' : ''}`;
    }
  };
  
  // Format progress data (words created out of target)
  const formatContentProgress = (): string => {
    if (!generationStatus) return '';
    
    const created = generationStatus.createdContent || 0;
    const target = generationStatus.targetWordCount;
    
    if (created === 0) return '';
    
    return `${created.toLocaleString()} / ${target.toLocaleString()} words`;
  };
  
  // Get stage-specific color
  const getStageColor = (): string => {
    if (!generationStatus?.stage) return 'text-white';
    
    const stageColors: Record<string, string> = {
      initializing: 'text-blue-300',
      outline: 'text-emerald-300',
      introduction: 'text-purple-300',
      sections: 'text-amber-300',
      conclusion: 'text-sky-300',
      references: 'text-rose-300',
      completed: 'text-green-300'
    };
    
    return stageColors[generationStatus.stage] || 'text-white';
  };
  
  // Capitalize stage name
  const capitalizeStage = (stage?: string): string => {
    if (!stage) return '';
    return stage.charAt(0).toUpperCase() + stage.slice(1);
  };
  
  return (
    <section className="backdrop-blur-[8px] bg-black/18 border border-[rgba(255,255,255,0.07)] rounded-[16px] shadow-[0_2px_10px_rgba(0,0,0,0.1)] px-6 py-4 relative overflow-hidden">
      {/* Clean radial gradient background */}
      <div className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(circle at center, #121212 0%, #050505 100%)' }}>
      </div>
      
      <div className="relative py-10">
        <div className="w-16 h-16 mx-auto mb-6 relative">
          <svg className="animate-spin text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
          </svg>
        </div>
        
        <h3 className="text-xl font-semibold text-white mb-3">Generating Your Research Report</h3>
        
        {generationStatus ? (
          <div className="mb-6">
            <p className="text-[#E5E7EB]">
              <span className={`font-semibold ${getStageColor()}`}>
                {capitalizeStage(generationStatus.stage)}
              </span>
              <span className="text-[#E5E7EB]"> stage • </span>
              {generationStatus.estimatedTimeRemaining && (
                <span className="text-[#E5E7EB]">
                  Estimated time: {formatTimeRemaining(generationStatus.estimatedTimeRemaining)}
                </span>
              )}
            </p>
            
            {formatContentProgress() && (
              <p className="text-[#E5E7EB] mt-1">
                <span className="font-medium text-green-300">{formatContentProgress()}</span>
                <span className="text-[#E5E7EB]"> generated</span>
              </p>
            )}
          </div>
        ) : (
          <p className="text-[#E5E7EB] mb-6">This may take 1-2 minutes depending on the complexity and length of the requested report</p>
        )}
        
        <div className="w-full bg-neutral-800 rounded-full h-2.5 mb-6 max-w-3xl mx-auto">
          <div 
            className="bg-white h-2.5 rounded-full transition-all duration-300" 
            style={{ width: `${progress}%` }}
          ></div>
        </div>
        
        <div className="text-sm text-[#E5E7EB]">
          {status}
        </div>
        
        {/* Verification Status Indicator - Only shown when sessionId exists */}
        {sessionId && (
          <VerificationStatusIndicator 
            sessionId={sessionId}
            fetchVerificationStatus={fetchVerificationStatus}
          />
        )}
      </div>
    </section>
  );
}
