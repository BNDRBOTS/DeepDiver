import { useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { useLocation } from "wouter";
import PaymentProcessorSelector, { PaymentProcessor } from "@/components/PaymentProcessorSelector";
import { FaStripe } from "react-icons/fa";
import { SiGumroad } from "react-icons/si";

export default function Checkout() {
  const [email, setEmail] = useState("");
  const [paymentProcessor, setPaymentProcessor] = useState<PaymentProcessor>("stripe");
  const [isLoading, setIsLoading] = useState(false);
  const { toast } = useToast();
  const [, setLocation] = useLocation();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      // PLACEHOLDER FOR DEMO: Simulate successful checkout
      toast({
        title: "Demo Mode",
        description: `This is a placeholder for ${paymentProcessor === "stripe" ? "Stripe" : "Gumroad"} payment. In production, this would redirect to the payment page.`,
      });
      
      // Simulate successful payment after 2 seconds
      setTimeout(() => {
        // Redirect to success page with a dummy session ID including processor info
        setLocation(`/checkout/success?session_id=demo_session_${paymentProcessor}_${Date.now()}`);
      }, 2000);

      // COMMENTED REAL IMPLEMENTATION:
      /*
      if (paymentProcessor === "stripe") {
        // Create Stripe checkout session
        const response = await apiRequest("POST", "/api/create-checkout-session", { 
          email,
          processor: "stripe" 
        });
        const data = await response.json();

        if (data.url) {
          // Redirect to Stripe checkout page
          window.location.href = data.url;
        } else {
          throw new Error("No checkout URL received");
        }
      } else {
        // Create Gumroad checkout session
        const response = await apiRequest("POST", "/api/create-gumroad-checkout", { 
          email,
          processor: "gumroad"
        });
        const data = await response.json();

        if (data.url) {
          // Redirect to Gumroad checkout page
          window.location.href = data.url;
        } else {
          throw new Error("No checkout URL received");
        }
      }
      */
    } catch (error) {
      console.error("Checkout error:", error);
      toast({
        title: "Checkout Failed",
        description: "There was an error initiating checkout. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="container max-w-md mx-auto py-12">
      <Card className="border-none shadow-2xl overflow-hidden bg-gradient-to-b from-[#13111C] to-black relative">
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
        
        <CardHeader className="relative pb-2">
          <CardTitle className="text-center text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-[#FF90E8] to-[#90FFCB]">
            Complete Your Purchase
          </CardTitle>
          <CardDescription className="text-center text-gray-400 max-w-xs mx-auto">
            Get access to DeepDiver's AI-powered comprehensive research reports
          </CardDescription>
        </CardHeader>
        
        <CardContent className="relative">
          <form onSubmit={handleSubmit}>
            <div className="grid w-full items-center gap-6">
              <div className="flex flex-col space-y-2">
                <Label htmlFor="email" className="text-gray-300">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="your@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="bg-gray-900/60 border-gray-700 focus:border-[#FF90E8] focus:ring-[#FF90E8]/20 transition-all"
                  required
                />
              </div>
              
              {/* Payment processor selection */}
              <div className="mt-2">
                <PaymentProcessorSelector 
                  selected={paymentProcessor}
                  onSelect={setPaymentProcessor}
                />
              </div>
            </div>
            
            <div className="mt-6 flex justify-center">
              <Button 
                type="submit" 
                className={`w-full max-w-xs py-6 text-lg font-medium transition-all duration-300 ${
                  paymentProcessor === "stripe" 
                    ? "bg-gradient-to-r from-[#535BFF] to-[#635BFF] hover:from-[#535BFF] hover:to-[#7467FF] shadow-[0_0_20px_rgba(99,91,255,0.5)]" 
                    : "bg-gradient-to-r from-[#FF70D8] to-[#FF90E8] hover:from-[#FF60D0] hover:to-[#FFA0F0] shadow-[0_0_20px_rgba(255,144,232,0.5)]"
                }`}
                disabled={isLoading}
              >
                {isLoading ? (
                  <span className="flex items-center justify-center gap-2">
                    <div className="w-5 h-5 border-2 border-t-transparent border-white rounded-full animate-spin"></div>
                    <span>Processing...</span>
                  </span>
                ) : (
                  <span className="flex items-center justify-center gap-2">
                    {paymentProcessor === "stripe" ? (
                      <FaStripe className="h-6 w-auto" />
                    ) : (
                      <SiGumroad className="h-5 w-auto" />
                    )}
                    <span>Complete Purchase</span>
                  </span>
                )}
              </Button>
            </div>
          </form>
        </CardContent>
        
        <CardFooter className="flex flex-col items-center pt-8 border-t border-gray-800 mt-8">
          <div className="text-sm mb-8 w-full max-w-sm mx-auto">
            <p className="font-medium text-center mb-6 text-[#90FFCB] text-lg">What you'll get:</p>
            <div className="space-y-6 flex flex-col items-center">
              <div className="text-center relative group">
                <p className="text-white font-medium">Access to premium research report generation</p>
                <div className="h-[2px] w-0 group-hover:w-full bg-gradient-to-r from-transparent via-[#90FFCB] to-transparent absolute bottom-0 left-0 transition-all duration-500 opacity-70"></div>
              </div>
              
              <div className="text-center relative group">
                <p className="text-white font-medium">AI-powered reports using GPT-4o</p>
                <div className="h-[2px] w-0 group-hover:w-full bg-gradient-to-r from-transparent via-[#90FFCB] to-transparent absolute bottom-0 left-0 transition-all duration-500 opacity-70"></div>
              </div>
              
              <div className="text-center relative group">
                <p className="text-white font-medium">Comprehensive, well-structured documents</p>
                <div className="h-[2px] w-0 group-hover:w-full bg-gradient-to-r from-transparent via-[#90FFCB] to-transparent absolute bottom-0 left-0 transition-all duration-500 opacity-70"></div>
              </div>
              
              <div className="text-center relative group">
                <p className="text-white font-medium">Academic citations and references</p>
                <div className="h-[2px] w-0 group-hover:w-full bg-gradient-to-r from-transparent via-[#90FFCB] to-transparent absolute bottom-0 left-0 transition-all duration-500 opacity-70"></div>
              </div>
            </div>
          </div>
          
          <Button 
            variant="outline" 
            onClick={() => setLocation("/")} 
            className="mt-2 border-gray-700 hover:bg-gray-800 hover:text-[#FF90E8] transition-colors py-5 px-8"
          >
            Return to Home
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}