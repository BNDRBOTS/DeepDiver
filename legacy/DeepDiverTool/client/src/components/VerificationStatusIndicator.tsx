import { useState, useEffect } from 'react';

interface VerificationStatus {
  enabled: boolean;
  status: string;
  progress: number;
  summary?: string;
}

interface VerificationStatusIndicatorProps {
  sessionId: string | null;
  fetchVerificationStatus: () => Promise<VerificationStatus | null>;
}

export default function VerificationStatusIndicator({ 
  sessionId, 
  fetchVerificationStatus 
}: VerificationStatusIndicatorProps) {
  const [status, setStatus] = useState<VerificationStatus | null>(null);
  const [isExpanded, setIsExpanded] = useState(false);

  // Poll for verification status
  useEffect(() => {
    if (!sessionId) return;
    
    // Initial fetch
    fetchVerificationStatus().then(setStatus);
    
    // Set up polling interval
    const interval = setInterval(async () => {
      const newStatus = await fetchVerificationStatus();
      setStatus(newStatus);
      
      // If verification is complete or failed, stop polling
      if (newStatus?.status === 'completed' || newStatus?.status === 'failed') {
        clearInterval(interval);
      }
    }, 5000); // Check every 5 seconds
    
    return () => clearInterval(interval);
  }, [sessionId, fetchVerificationStatus]);
  
  // If verification is not enabled or there's no status yet, don't render
  if (!status || !status.enabled) return null;
  
  // Helper function to get status color
  const getStatusColor = () => {
    switch (status.status) {
      case 'completed':
        return 'text-green-400';
      case 'in-progress':
        return 'text-blue-400';
      case 'initializing':
        return 'text-yellow-400';
      case 'failed':
        return 'text-red-400';
      default:
        return 'text-gray-400';
    }
  };
  
  // Format status text
  const getStatusText = () => {
    switch (status.status) {
      case 'completed':
        return 'Verification Complete';
      case 'in-progress':
        return `Verifying Facts (${Math.round(status.progress * 100)}%)`;
      case 'initializing':
        return 'Initializing Verification';
      case 'failed':
        return 'Verification Failed';
      default:
        return 'Verification Status Unknown';
    }
  };
  
  return (
    <div className="mt-6 bg-black/24 border border-[rgba(255,255,255,0.07)] rounded-lg p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <div className={`h-2.5 w-2.5 rounded-full ${getStatusColor()}`}></div>
          <span className="text-[13px] font-medium tracking-[0px] leading-[1.5] text-[#E5E7EB]">
            {getStatusText()}
          </span>
        </div>
        {status.summary && (
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="text-[12px] text-[#9CA3AF] hover:text-[#E5E7EB] transition-colors duration-150"
          >
            {isExpanded ? 'Hide Details' : 'Show Details'}
          </button>
        )}
      </div>
      
      {/* Progress bar */}
      {status.status === 'in-progress' && (
        <div className="w-full h-1.5 bg-gray-700 rounded-full mt-2">
          <div 
            className="h-1.5 bg-blue-500 rounded-full" 
            style={{ width: `${Math.round(status.progress * 100)}%` }}
          ></div>
        </div>
      )}
      
      {/* Summary section */}
      {isExpanded && status.summary && (
        <div className="mt-4 text-[13px] text-[#E5E7EB] bg-black/12 rounded p-3 leading-[1.6]">
          <h4 className="font-medium mb-2">Verification Summary</h4>
          <div dangerouslySetInnerHTML={{ __html: status.summary.replace(/\n/g, '<br>') }} />
        </div>
      )}
    </div>
  );
}