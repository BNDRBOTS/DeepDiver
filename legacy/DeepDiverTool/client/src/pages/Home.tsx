import { useState, useEffect } from 'react';
import Header from '@/components/Header';
import KeysSetupSection from '@/components/KeysSetupSection';
import PaywallSection from '@/components/PaywallSection';
import ResearchForm from '@/components/ResearchForm';
import LoadingSection from '@/components/LoadingSection';
import ReportSection from '@/components/ReportSection';
import Footer from '@/components/Footer';
import { useApiKeys } from '@/hooks/useApiKeys';
import { usePurchase } from '@/hooks/usePurchase';
import { useResearch } from '@/hooks/useResearch';

export default function Home() {
  const { apiKeysReady, saveApiKeys } = useApiKeys();
  const { purchased, handlePurchase } = usePurchase();
  const { 
    report, 
    isGenerating, 
    generateProgress, 
    loadingStatus, 
    generationStatus,
    sessionId,
    generateReport, 
    resetReport,
    fetchVerificationStatus
  } = useResearch();

  // Current visibility state
  const [visibleSection, setVisibleSection] = useState<
    'keys' | 'paywall' | 'form' | 'loading' | 'report'
  >('keys');

  // Update the visible section based on application state
  useEffect(() => {
    if (!apiKeysReady) {
      setVisibleSection('keys');
    } else if (!purchased) {
      setVisibleSection('paywall');
    } else if (isGenerating) {
      setVisibleSection('loading');
    } else if (report) {
      setVisibleSection('report');
    } else {
      setVisibleSection('form');
    }
  }, [apiKeysReady, purchased, isGenerating, report]);

  const handleKeysSubmit = (keys: {
    openaiApiKey: string;
    lemonSqueezyApiKey: string;
    lemonSqueezyStoreId: string;
    lemonSqueezyVariantId: string;
  }) => {
    saveApiKeys(keys);
  };

  const handleNewReport = () => {
    resetReport();
  };

  return (
    <div className="bg-black text-white min-h-screen relative overflow-hidden">
      {/* Background texture pattern */}
      <div className="absolute inset-0 opacity-10 mix-blend-overlay pointer-events-none" 
           style={{ 
             backgroundImage: 'url("data:image/svg+xml,%3Csvg width=\'100\' height=\'100\' viewBox=\'0 0 100 100\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cpath d=\'M11 18c3.866 0 7-3.134 7-7s-3.134-7-7-7-7 3.134-7 7 3.134 7 7 7zm48 25c3.866 0 7-3.134 7-7s-3.134-7-7-7-7 3.134-7 7 3.134 7 7 7zm-43-7c1.657 0 3-1.343 3-3s-1.343-3-3-3-3 1.343-3 3 1.343 3 3 3zm63 31c1.657 0 3-1.343 3-3s-1.343-3-3-3-3 1.343-3 3 1.343 3 3 3zM34 90c1.657 0 3-1.343 3-3s-1.343-3-3-3-3 1.343-3 3 1.343 3 3 3zm56-76c1.657 0 3-1.343 3-3s-1.343-3-3-3-3 1.343-3 3 1.343 3 3 3zM12 86c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm28-65c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm23-11c2.76 0 5-2.24 5-5s-2.24-5-5-5-5 2.24-5 5 2.24 5 5 5zm-6 60c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm29 22c2.76 0 5-2.24 5-5s-2.24-5-5-5-5 2.24-5 5 2.24 5 5 5zM32 63c2.76 0 5-2.24 5-5s-2.24-5-5-5-5 2.24-5 5 2.24 5 5 5zm57-13c2.76 0 5-2.24 5-5s-2.24-5-5-5-5 2.24-5 5 2.24 5 5 5zm-9-21c1.105 0 2-.895 2-2s-.895-2-2-2-2 .895-2 2 .895 2 2 2zM60 91c1.105 0 2-.895 2-2s-.895-2-2-2-2 .895-2 2 .895 2 2 2zM35 41c1.105 0 2-.895 2-2s-.895-2-2-2-2 .895-2 2 .895 2 2 2zM12 60c1.105 0 2-.895 2-2s-.895-2-2-2-2 .895-2 2 .895 2 2 2z\' fill=\'%23ffffff\' fill-opacity=\'1\' fill-rule=\'evenodd\'/%3E%3C/svg%3E")',
             backgroundSize: '100px'
           }}>
      </div>
      
      {/* Background color gradients */}
      <div className="absolute inset-0 pointer-events-none">
        {/* Top-left magenta glow */}
        <div className="absolute top-0 left-0 w-[600px] h-[400px] bg-[#c71585] opacity-5 blur-[150px] rounded-full"></div>
        
        {/* Bottom-right green glow */}
        <div className="absolute bottom-0 right-0 w-[600px] h-[400px] bg-[#90FFCB] opacity-5 blur-[150px] rounded-full"></div>
        
        {/* Center dark glow to create depth */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[1200px] h-[800px] bg-black opacity-60 blur-[100px] rounded-full"></div>
      </div>
      
      <div className="relative max-w-4xl mx-auto p-4 sm:p-6 md:p-8">
        <Header />
        
        <div className="space-y-6">
          {visibleSection === 'keys' && (
            <KeysSetupSection onSubmit={handleKeysSubmit} />
          )}
          
          {visibleSection === 'paywall' && (
            <PaywallSection onPurchase={handlePurchase} />
          )}
          
          {visibleSection === 'form' && (
            <ResearchForm onSubmit={generateReport} />
          )}
          
          {visibleSection === 'loading' && (
            <LoadingSection 
              progress={generateProgress} 
              status={loadingStatus}
              generationStatus={generationStatus}
              sessionId={sessionId}
              fetchVerificationStatus={fetchVerificationStatus}
            />
          )}
          
          {visibleSection === 'report' && report && (
            <ReportSection report={report} onNewReport={handleNewReport} />
          )}
        </div>
        
        <Footer />
      </div>
    </div>
  );
}
