import { useState } from "react";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { FaStripe } from "react-icons/fa6";
import { SiGumroad } from "react-icons/si";

export type PaymentProcessor = "stripe" | "gumroad";

interface PaymentProcessorSelectorProps {
  selected: PaymentProcessor;
  onSelect: (processor: PaymentProcessor) => void;
}

export default function PaymentProcessorSelector({ 
  selected, 
  onSelect 
}: PaymentProcessorSelectorProps) {
  return (
    <div className="mb-8">
      <p className="text-sm font-medium mb-4 text-center text-gray-300">Select Payment Processor</p>
      <div className="flex justify-center gap-6 mx-auto">
        {/* Stripe Option */}
        <div className="relative w-full max-w-[180px]" onClick={() => onSelect("stripe")}>
          <Card 
            className={`group relative flex items-center justify-center p-6 cursor-pointer transition-all duration-300 bg-gradient-to-br from-gray-900/90 to-black 
              ${selected === "stripe" 
                ? "border-[#635BFF] shadow-[0_0_20px_rgba(99,91,255,0.6)] transform scale-105" 
                : "border-gray-800 hover:border-[#635BFF]/50 hover:shadow-[0_0_15px_rgba(99,91,255,0.3)]"
              }`}
          >
            {/* Glow effect */}
            <div className={`absolute inset-0 rounded-lg transition-opacity duration-300 pointer-events-none
              ${selected === "stripe" ? "opacity-100" : "opacity-0 group-hover:opacity-30"}`}>
              <div className="absolute inset-0 bg-[#635BFF]/5 rounded-lg"></div>
              <div className="absolute -inset-[1px] bg-gradient-to-r from-[#635BFF]/30 to-transparent rounded-lg opacity-50 blur-[2px]"></div>
            </div>
            
            <div className="flex flex-col items-center text-center gap-3 relative">
              <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors duration-300
                ${selected === "stripe" 
                  ? "border-[#635BFF] bg-[#635BFF]/10" 
                  : "border-gray-600 group-hover:border-[#635BFF]/50"
                }`}>
                {selected === "stripe" && (
                  <div className="w-2.5 h-2.5 rounded-full bg-[#635BFF]"></div>
                )}
              </div>
              <div className="flex flex-col items-center gap-2 cursor-pointer">
                <FaStripe className={`h-8 w-auto transition-colors duration-300 
                  ${selected === "stripe" ? "text-[#635BFF]" : "text-[#635BFF]/70 group-hover:text-[#635BFF]/90"}`} />
                <span className={`font-medium transition-colors duration-300
                  ${selected === "stripe" ? "text-[#635BFF]" : "text-gray-400 group-hover:text-gray-300"}`}>
                  Stripe
                </span>
              </div>
            </div>
          </Card>
        </div>
        
        {/* Gumroad Option */}
        <div className="relative w-full max-w-[180px]" onClick={() => onSelect("gumroad")}>
          <Card 
            className={`group relative flex items-center justify-center p-6 cursor-pointer transition-all duration-300 bg-gradient-to-br from-gray-900/90 to-black
              ${selected === "gumroad" 
                ? "border-[#FF90E8] shadow-[0_0_20px_rgba(255,144,232,0.6)] transform scale-105" 
                : "border-gray-800 hover:border-[#FF90E8]/50 hover:shadow-[0_0_15px_rgba(255,144,232,0.3)]"
              }`}
          >
            {/* Glow effect */}
            <div className={`absolute inset-0 rounded-lg transition-opacity duration-300 pointer-events-none
              ${selected === "gumroad" ? "opacity-100" : "opacity-0 group-hover:opacity-30"}`}>
              <div className="absolute inset-0 bg-[#FF90E8]/5 rounded-lg"></div>
              <div className="absolute -inset-[1px] bg-gradient-to-r from-[#FF90E8]/30 to-transparent rounded-lg opacity-50 blur-[2px]"></div>
            </div>
            
            <div className="flex flex-col items-center text-center gap-3 relative">
              <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-colors duration-300
                ${selected === "gumroad" 
                  ? "border-[#FF90E8] bg-[#FF90E8]/10" 
                  : "border-gray-600 group-hover:border-[#FF90E8]/50"
                }`}>
                {selected === "gumroad" && (
                  <div className="w-2.5 h-2.5 rounded-full bg-[#FF90E8]"></div>
                )}
              </div>
              <div className="flex flex-col items-center gap-2 cursor-pointer">
                <SiGumroad className={`h-7 w-auto transition-colors duration-300 
                  ${selected === "gumroad" ? "text-[#FF90E8]" : "text-[#FF90E8]/70 group-hover:text-[#FF90E8]/90"}`} />
                <span className={`font-medium transition-colors duration-300
                  ${selected === "gumroad" ? "text-[#FF90E8]" : "text-gray-400 group-hover:text-gray-300"}`}>
                  Gumroad
                </span>
              </div>
            </div>
          </Card>
        </div>
      </div>
      
      {/* Hidden RadioGroup to maintain the same API */}
      <div className="hidden">
        <RadioGroup 
          value={selected} 
          onValueChange={(value) => onSelect(value as PaymentProcessor)}
        >
          <RadioGroupItem value="stripe" id="stripe-hidden" />
          <RadioGroupItem value="gumroad" id="gumroad-hidden" />
        </RadioGroup>
      </div>
    </div>
  );
}