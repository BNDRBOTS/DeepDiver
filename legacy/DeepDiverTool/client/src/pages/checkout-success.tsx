import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { usePurchase } from "@/hooks/usePurchase";

export default function CheckoutSuccess() {
  const [isVerifying, setIsVerifying] = useState(true);
  const [isSuccess, setIsSuccess] = useState(false);
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const { handlePurchase } = usePurchase();

  useEffect(() => {
    const verifyPayment = async () => {
      try {
        // Get the session_id from the URL
        const urlParams = new URLSearchParams(window.location.search);
        const sessionId = urlParams.get("session_id");

        if (!sessionId) {
          setIsSuccess(false);
          setIsVerifying(false);
          return;
        }

        // PLACEHOLDER FOR DEMO: Check if this is a demo session
        if (sessionId.startsWith('demo_session_')) {
          // Simulate API verification delay
          await new Promise(resolve => setTimeout(resolve, 1500));
          
          // Get payment processor from session ID
          const processorInfo = sessionId.includes('_stripe_') ? 'Stripe' : 
                                sessionId.includes('_gumroad_') ? 'Gumroad' : 'payment';
          
          // Mark as successful for demo
          setIsSuccess(true);
          // Mark purchase as successful so it doesn't show paywall again
          handlePurchase();
          
          toast({
            title: `Demo ${processorInfo} Payment Successful!`,
            description: `This is a demo successful payment using ${processorInfo}. In production, this would verify with the payment provider.`,
          });
          
          // Set a cookie to simulate logged-in state
          document.cookie = "user_id=demo_user_1; path=/; max-age=86400";
          
          // Redirect to home page after 3 seconds
          setTimeout(() => {
            setLocation("/");
          }, 3000);
          setIsVerifying(false);
          return;
        }

        // REAL IMPLEMENTATION (Commented out for now)
        /*
        // Verify with backend
        const response = await apiRequest(
          "GET", 
          `/api/checkout/success?session_id=${sessionId}`
        );

        if (response.ok) {
          setIsSuccess(true);
          toast({
            title: "Payment Successful!",
            description: "Thank you for your purchase. You now have access to our research report generator.",
          });
          // Redirect to home page after 3 seconds
          setTimeout(() => {
            setLocation("/");
          }, 3000);
        } else {
          setIsSuccess(false);
          toast({
            title: "Payment Verification Failed",
            description: "We couldn't verify your payment. Please contact support.",
            variant: "destructive",
          });
        }
        */
        
        // For non-demo mode with placeholder
        setIsSuccess(true);
        // Mark purchase as successful so it doesn't show paywall again
        handlePurchase();
        
        toast({
          title: "Demo Payment Successful!",
          description: "This is a simulated successful payment.",
        });
        setTimeout(() => {
          setLocation("/");
        }, 3000);
        
      } catch (error) {
        console.error("Payment verification error:", error);
        setIsSuccess(false);
      } finally {
        setIsVerifying(false);
      }
    };

    verifyPayment();
  }, [toast, setLocation, handlePurchase]);

  return (
    <div className="container max-w-md mx-auto py-12">
      <Card className="border-none shadow-2xl overflow-hidden bg-gradient-to-b from-[#13111C] to-black">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[500px] h-[150px] bg-[#FF90E8] opacity-10 blur-[100px]"></div>
          <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[500px] h-[150px] bg-[#90FFCB] opacity-10 blur-[100px]"></div>
        </div>
        
        <CardHeader className="relative pb-2">
          <CardTitle className={`text-center text-3xl font-bold bg-clip-text text-transparent
            ${isVerifying 
              ? "bg-gradient-to-r from-blue-400 to-indigo-400"
              : isSuccess
                ? "bg-gradient-to-r from-[#90FFCB] to-emerald-400"
                : "bg-gradient-to-r from-red-400 to-pink-400"
            }`}>
            {isVerifying 
              ? "Verifying Payment..." 
              : isSuccess 
                ? "Payment Successful!" 
                : "Payment Verification Failed"}
          </CardTitle>
          <CardDescription className="text-center text-gray-400 max-w-xs mx-auto">
            {isVerifying 
              ? "Please wait while we verify your payment."
              : isSuccess
                ? "Thank you for your purchase! You now have access to our research report generator."
                : "We couldn't verify your payment. Please try again or contact support."}
          </CardDescription>
        </CardHeader>
        
        <CardContent className="relative">
          {isVerifying ? (
            <div className="flex justify-center items-center py-16">
              <div className="relative">
                <div className="w-16 h-16 border-4 border-[#FF90E8]/30 border-t-[#FF90E8] rounded-full animate-spin"></div>
                <div className="absolute top-0 left-0 w-16 h-16 border-4 border-t-transparent border-[#90FFCB]/20 rounded-full animate-spin" style={{ animationDirection: 'reverse', animationDuration: '1.5s' }}></div>
              </div>
            </div>
          ) : isSuccess ? (
            <div className="text-center py-8">
              <div className="relative w-20 h-20 mx-auto mb-6">
                <div className="absolute inset-0 rounded-full bg-[#90FFCB]/20 animate-pulse"></div>
                <div className="relative w-full h-full bg-gradient-to-br from-[#90FFCB]/20 to-[#90FFCB]/10 rounded-full flex items-center justify-center">
                  <div className="w-12 h-12 bg-[#90FFCB]/20 rounded-full flex items-center justify-center">
                    <svg className="w-8 h-8 text-[#90FFCB]" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  </div>
                </div>
                <div className="absolute -inset-2 rounded-full border border-[#90FFCB]/30 animate-ping opacity-50" style={{ animationDuration: '3s' }}></div>
              </div>
              <p className="text-gray-300">Redirecting you to the home page in a few seconds...</p>
            </div>
          ) : (
            <div className="text-center py-8">
              <div className="relative w-20 h-20 mx-auto mb-6">
                <div className="absolute inset-0 rounded-full bg-red-500/20"></div>
                <div className="relative w-full h-full bg-gradient-to-br from-red-500/20 to-red-500/10 rounded-full flex items-center justify-center">
                  <div className="w-12 h-12 bg-red-500/20 rounded-full flex items-center justify-center">
                    <svg className="w-8 h-8 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </div>
                </div>
              </div>
            </div>
          )}
        </CardContent>
        
        <CardFooter className="flex justify-center pt-4 pb-8">
          <Button 
            onClick={() => setLocation("/")} 
            disabled={isVerifying}
            className={`px-6 py-5 transition-all ${
              isSuccess 
                ? "bg-gradient-to-r from-[#70FFC0] to-[#90FFCB] hover:from-[#60FFBB] hover:to-[#A0FFCF] text-gray-900 font-medium shadow-[0_0_20px_rgba(144,255,203,0.4)]" 
                : "bg-gradient-to-r from-[#FF70D8] to-[#FF90E8] hover:from-[#FF60D0] hover:to-[#FFA0F0] shadow-[0_0_20px_rgba(255,144,232,0.4)]"
            }`}
          >
            Return to Home
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}