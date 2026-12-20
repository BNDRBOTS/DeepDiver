import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";

export default function CheckoutCancel() {
  const [, setLocation] = useLocation();

  return (
    <div className="container max-w-md mx-auto py-12">
      <Card className="border-none shadow-2xl overflow-hidden bg-gradient-to-b from-[#13111C] to-black">
        <div className="absolute inset-0 pointer-events-none">
          <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[500px] h-[150px] bg-[#FF90E8] opacity-10 blur-[100px]"></div>
          <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-[500px] h-[150px] bg-[#90FFCB] opacity-10 blur-[100px]"></div>
        </div>
        
        <CardHeader className="relative pb-2">
          <CardTitle className="text-center text-3xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-amber-400 to-yellow-400">
            Payment Cancelled
          </CardTitle>
          <CardDescription className="text-center text-gray-400 max-w-xs mx-auto">
            Your payment process was cancelled. No charges have been made.
          </CardDescription>
        </CardHeader>
        
        <CardContent className="relative">
          <div className="text-center py-8">
            <div className="relative w-20 h-20 mx-auto mb-6">
              <div className="absolute inset-0 rounded-full bg-amber-500/20 animate-pulse"></div>
              <div className="relative w-full h-full bg-gradient-to-br from-amber-500/20 to-amber-500/10 rounded-full flex items-center justify-center">
                <div className="w-12 h-12 bg-amber-500/20 rounded-full flex items-center justify-center">
                  <svg className="w-8 h-8 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  </svg>
                </div>
              </div>
            </div>
            <p className="text-gray-300 max-w-xs mx-auto">You can try again anytime you want.</p>
          </div>
        </CardContent>
        
        <CardFooter className="flex flex-col space-y-3 pt-4 pb-8 items-center">
          <Button 
            onClick={() => setLocation("/checkout")} 
            className="w-full max-w-xs py-6 bg-gradient-to-r from-[#FF70D8] to-[#FF90E8] hover:from-[#FF60D0] hover:to-[#FFA0F0] shadow-[0_0_20px_rgba(255,144,232,0.4)] transition-all text-lg font-medium"
          >
            Try Again
          </Button>
          <Button 
            variant="outline" 
            onClick={() => setLocation("/")} 
            className="w-full max-w-xs py-6 border-gray-700 bg-gray-900/60 hover:bg-gray-800 hover:text-[#FF90E8] transition-colors"
          >
            Return to Home
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}