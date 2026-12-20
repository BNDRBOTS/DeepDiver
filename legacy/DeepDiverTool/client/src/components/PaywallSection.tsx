import { apiRequest } from '@/lib/queryClient';
import { useState, useEffect } from 'react';
import { useToast } from '@/hooks/use-toast';
import { useLocation } from 'wouter';

interface PaywallSectionProps {
  onPurchase: () => void;
}

export default function PaywallSection({ onPurchase }: PaywallSectionProps) {
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();
  const [, setLocation] = useLocation();
  const [clickCount, setClickCount] = useState(0);

  // Check purchase status on load
  useEffect(() => {
    const checkInitialPurchaseStatus = async () => {
      try {
        const response = await apiRequest('GET', '/api/purchase-status', {});
        const data = await response.json();
        
        if (data.purchased) {
          onPurchase();
        }
      } catch (error) {
        console.error('Status check error:', error);
      }
    };

    checkInitialPurchaseStatus();
  }, [onPurchase]);

  // Easter egg: Developer bypass for testing
  const handleLogoClick = async () => {
    setClickCount(prev => prev + 1);
    
    // After 5 quick clicks on the header, activate bypass
    if (clickCount === 4) {
      try {
        setIsLoading(true);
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
          return; // Exit early to prevent state reset
        }
      } catch (error) {
        console.error('Bypass error:', error);
        toast({
          title: "Error",
          description: "Could not activate developer mode.",
          variant: "destructive",
        });
      } finally {
        if (!isLoading) return; // Don't reset if we exited early
        setIsLoading(false);
        setClickCount(0);
      }
    }
  };

  const handlePurchaseClick = () => {
    // Navigate to the checkout page
    setLocation('/checkout');
  };

  return (
    <section className="border-none shadow-2xl overflow-hidden bg-gradient-to-b from-[#13111C] to-black rounded-lg relative">
      {/* Background texture and glows */}
      <div className="absolute inset-0 opacity-10 mix-blend-screen pointer-events-none" 
           style={{ 
             backgroundImage: 'url("data:image/svg+xml,%3Csvg width=\'100\' height=\'100\' viewBox=\'0 0 100 100\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cpath d=\'M11 18c3.866 0 7-3.134 7-7s-3.134-7-7-7-7 3.134-7 7 3.134 7 7 7zm48 25c3.866 0 7-3.134 7-7s-3.134-7-7-7-7 3.134-7 7 3.134 7 7 7zm-43-7c1.657 0 3-1.343 3-3s-1.343-3-3-3-3 1.343-3 3 1.343 3 3 3zm63 31c1.657 0 3-1.343 3-3s-1.343-3-3-3-3 1.343-3 3 1.343 3 3 3zM34 90c1.657 0 3-1.343 3-3s-1.343-3-3-3-3 1.343-3 3 1.343 3 3 3zm56-76c1.657 0 3-1.343 3-3s-1.343-3-3-3-3 1.343-3 3 1.343 3 3 3zM12 86c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm28-65c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm23-11c2.76 0 5-2.24 5-5s-2.24-5-5-5-5 2.24-5 5 2.24 5 5 5zm-6 60c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm29 22c2.76 0 5-2.24 5-5s-2.24-5-5-5-5 2.24-5 5 2.24 5 5 5zM32 63c2.76 0 5-2.24 5-5s-2.24-5-5-5-5 2.24-5 5 2.24 5 5 5zm57-13c2.76 0 5-2.24 5-5s-2.24-5-5-5-5 2.24-5 5 2.24 5 5 5zm-9-21c1.105 0 2-.895 2-2s-.895-2-2-2-2 .895-2 2 .895 2 2 2zM60 91c1.105 0 2-.895 2-2s-.895-2-2-2-2 .895-2 2 .895 2 2 2zM35 41c1.105 0 2-.895 2-2s-.895-2-2-2-2 .895-2 2 .895 2 2 2zM12 60c1.105 0 2-.895 2-2s-.895-2-2-2-2 .895-2 2 .895 2 2 2z\' fill=\'%23ffffff\' fill-opacity=\'0.1\' fill-rule=\'evenodd\'/%3E%3C/svg%3E")',
             backgroundSize: '150px'
           }}>
      </div>
      
      <div className="absolute inset-0 pointer-events-none">
        {/* Top magenta glow */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[300px] bg-[#FF90E8] opacity-10 blur-[120px]"></div>
        
        {/* Bottom mint glow */}
        <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[600px] h-[300px] bg-[#90FFCB] opacity-10 blur-[120px]"></div>
        
        {/* Dark center glow */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[400px] h-[400px] bg-black opacity-40 blur-[100px] rounded-full"></div>
      </div>
      
      <div className="p-8 relative">
        <div className="text-center">
          <h2 
            onClick={handleLogoClick} 
            className="text-3xl font-bold mb-2 bg-clip-text text-transparent bg-gradient-to-r from-[#FF90E8] to-[#90FFCB] cursor-pointer"
          >
            Unlock Premium Research Assistant
          </h2>
          <p className="text-gray-400 mb-6 max-w-lg mx-auto">
            Get unlimited access to generate in-depth research reports with a one-time purchase.
          </p>
          
          <div className="space-y-8 mb-8 max-w-lg mx-auto">
            {/* Features with neon underlines instead of bullet points */}
            <div className="text-center relative group">
              <p className="text-white font-medium">GPT-4o powered research synthesis</p>
              <div className="h-[2px] w-0 group-hover:w-full bg-gradient-to-r from-transparent via-[#90FFCB] to-transparent absolute bottom-0 left-0 transition-all duration-500 opacity-70"></div>
            </div>
            
            <div className="text-center relative group">
              <p className="text-white font-medium">Academic-quality citations & references</p>
              <div className="h-[2px] w-0 group-hover:w-full bg-gradient-to-r from-transparent via-[#90FFCB] to-transparent absolute bottom-0 left-0 transition-all duration-500 opacity-70"></div>
            </div>
            
            <div className="text-center relative group">
              <p className="text-white font-medium">Customizable report length & format</p>
              <div className="h-[2px] w-0 group-hover:w-full bg-gradient-to-r from-transparent via-[#90FFCB] to-transparent absolute bottom-0 left-0 transition-all duration-500 opacity-70"></div>
            </div>
            
            <div className="text-center relative group">
              <p className="text-white font-medium">Printable & shareable results</p>
              <div className="h-[2px] w-0 group-hover:w-full bg-gradient-to-r from-transparent via-[#90FFCB] to-transparent absolute bottom-0 left-0 transition-all duration-500 opacity-70"></div>
            </div>
          </div>
          
          <div className="flex items-center justify-center mb-8">
            <div className="flex items-baseline">
              <span className="text-3xl font-bold text-white mr-2">$19.99</span>
              <span className="text-sm text-gray-400">one-time payment</span>
            </div>
            <div className="ml-4 text-sm text-[#90FFCB] font-medium bg-[#90FFCB]/10 px-3 py-1 rounded-full border border-[#90FFCB]/20">
              Lifetime Access
            </div>
          </div>
          
          <button 
            onClick={handlePurchaseClick}
            disabled={isLoading}
            className="w-full max-w-xs py-6 mx-auto text-lg font-medium transition-all duration-300 bg-gradient-to-r from-[#FF70D8] to-[#FF90E8] hover:from-[#FF60D0] hover:to-[#FFA0F0] shadow-[0_0_20px_rgba(255,144,232,0.5)] rounded-md disabled:opacity-70 disabled:cursor-not-allowed flex items-center justify-center"
          >
            {isLoading ? (
              <span className="flex items-center justify-center gap-2">
                <div className="w-5 h-5 border-2 border-t-transparent border-white rounded-full animate-spin"></div>
                <span>Processing...</span>
              </span>
            ) : (
              <span className="flex items-center justify-center gap-2">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                </svg>
                <span>Buy Now</span>
              </span>
            )}
          </button>
          
          <p className="text-center text-xs text-gray-400 mt-4">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 inline mr-1" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
            </svg>
            Secure checkout powered by Stripe
          </p>
        </div>
      </div>
      
      <div className="bg-[#13111C]/80 px-6 py-4 border-t border-gray-800 relative">
        <div className="flex items-center justify-center space-x-6 text-gray-400">
          <div className="flex items-center">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-[#90FFCB] mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <span className="text-sm">30-day refund</span>
          </div>
          <div className="flex items-center">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-[#90FFCB] mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
            <span className="text-sm">Secure payment</span>
          </div>
          <div className="flex items-center">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-[#90FFCB] mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 5.636l-3.536 3.536m0 5.656l3.536 3.536M9.172 9.172L5.636 5.636m3.536 9.192l-3.536 3.536M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-5 0a4 4 0 11-8 0 4 4 0 018 0z" />
            </svg>
            <span className="text-sm">24/7 support</span>
          </div>
        </div>
      </div>
    </section>
  );
}
