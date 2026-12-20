import { useState } from 'react';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';

export default function Header() {
  const [logoClickCount, setLogoClickCount] = useState(0);
  const [isDevMode, setIsDevMode] = useState(false);
  const { toast } = useToast();
  
  // Easter egg: Developer bypass for testing
  const handleLogoClick = async () => {
    setLogoClickCount(prev => prev + 1);
    
    // After 5 quick clicks on the header, activate bypass
    if (logoClickCount === 4) {
      try {
        setIsDevMode(true);
        const response = await apiRequest('POST', '/api/dev-bypass-paywall', {});
        const data = await response.json();
        
        if (data.success) {
          toast({
            title: "Developer Mode",
            description: "Paywall bypassed for testing. Reloading page...",
            variant: "default",
          });
          
          // Wait a moment for the cookie to be set and toast to be visible
          setTimeout(() => {
            // Force page refresh to update all components and apply the demo_user_1 cookie
            window.location.href = '/';
          }, 1500);
          return; // Prevent the finally block from resetting state
        }
      } catch (error) {
        console.error('Bypass error:', error);
        toast({
          title: "Error",
          description: "Could not activate developer mode.",
          variant: "destructive",
        });
      } finally {
        // Only reset if we didn't return early with success
        setIsDevMode(false);
        setLogoClickCount(0);
      }
    }
  };
  
  return (
    <header className="mb-10">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-4">
          {/* Logo with precise styling */}
          <div className="relative cursor-pointer" onClick={handleLogoClick}>
            <div className={`relative w-10 h-10 flex items-center justify-center bg-black/18 backdrop-blur-[8px] rounded-full border border-[rgba(255,255,255,0.07)] shadow-[0_2px_10px_rgba(0,0,0,0.1)] ${isDevMode ? 'animate-pulse' : ''}`}>
              <svg className="w-5 h-5 text-[#E5E7EB]" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
                <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-5-9h10v2H7zm2-4h6v2H9zm0 8h6v2H9z"/>
              </svg>
            </div>
          </div>
          
          {/* Typography with precise styling */}
          <div className="cursor-pointer" onClick={handleLogoClick}>
            <h1 className="text-[20px] font-semibold tracking-[-0.5px] leading-[1.5] text-white">DeepDiver</h1>
            <p className="text-[13px] font-medium tracking-[0px] leading-[1.5] text-[#E5E7EB]">AI Research Assistant</p>
          </div>
        </div>
      </div>
      
      {/* Modern header banner with precise glass effect */}
      <div className="backdrop-blur-[8px] bg-black/18 border border-[rgba(255,255,255,0.07)] rounded-[16px] shadow-[0_2px_10px_rgba(0,0,0,0.1)] px-6 py-4 relative overflow-hidden">
        {/* Clean radial gradient background */}
        <div className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(circle at center, #121212 0%, #050505 100%)' }}>
        </div>
        
        <div className="relative">
          <h2 className="text-[24px] leading-[1.5] md:text-[28px] font-semibold tracking-[-0.5px] text-white mb-2">Professional Research Reports in Minutes</h2>
          <p className="text-[#E5E7EB] text-[16px] leading-[1.5] tracking-[0px] font-medium mb-0 max-w-2xl">Leverage AI to generate comprehensive, academic-quality research on any topic</p>
        </div>
      </div>
    </header>
  );
}
