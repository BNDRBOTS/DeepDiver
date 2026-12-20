import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

const researchFormSchema = z.object({
  topic: z.string().min(3, 'Research topic must be at least 3 characters'),
  reportLength: z.string(),
  customLength: z.string().optional(),
  additionalRequirements: z.string().optional(),
  includeReferences: z.boolean().default(true),
  // Fact verification options
  enableFactVerification: z.boolean().default(true),
  verificationLevel: z.enum(['low', 'medium', 'high']).default('medium'),
  showAdvancedOptions: z.boolean().default(false),
});

type ResearchFormData = z.infer<typeof researchFormSchema>;

interface ResearchFormProps {
  onSubmit: (data: {
    topic: string;
    wordCount: number;
    additionalRequirements?: string;
    includeReferences: boolean;
    // Fact verification options
    enableFactVerification?: boolean;
    verificationLevel?: 'low' | 'medium' | 'high';
  }) => void;
}

export default function ResearchForm({ onSubmit }: ResearchFormProps) {
  const [showCustomLength, setShowCustomLength] = useState(false);
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm<ResearchFormData>({
    resolver: zodResolver(researchFormSchema),
    defaultValues: {
      reportLength: '7',
      includeReferences: true,
      enableFactVerification: true,
      verificationLevel: 'medium',
      showAdvancedOptions: false,
    }
  });
  
  // Watch the enableFactVerification field to conditionally show verification level
  const enableFactVerification = watch('enableFactVerification');

  const onFormSubmit = (data: ResearchFormData) => {
    let wordCount: number;
    
    if (data.reportLength === 'custom' && data.customLength) {
      wordCount = parseInt(data.customLength);
    } else {
      // Convert pages to approximate word count
      // Use a higher word count per page (550) to ensure deeper content generation
      const pages = parseInt(data.reportLength);
      wordCount = pages * 550; // 550 words per page for more comprehensive content
    }
    
    // Ensure minimum word count for proper depth
    wordCount = Math.max(wordCount, 1500);
    
    // Include fact verification options if advanced settings were shown
    onSubmit({
      topic: data.topic,
      wordCount,
      additionalRequirements: data.additionalRequirements,
      includeReferences: data.includeReferences,
      // Include fact verification options
      enableFactVerification: data.enableFactVerification,
      verificationLevel: data.verificationLevel,
    });
  };

  const handleReportLengthChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setShowCustomLength(e.target.value === 'custom');
  };

  return (
    <section className="backdrop-blur-[8px] bg-black/18 border border-[rgba(255,255,255,0.07)] rounded-[16px] shadow-[0_2px_10px_rgba(0,0,0,0.1)] px-6 py-4 relative overflow-hidden">
      {/* Clean radial gradient background */}
      <div className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(circle at center, #121212 0%, #050505 100%)' }}>
      </div>
      
      <div className="relative">
        <h2 className="text-[20px] font-semibold tracking-[-0.5px] leading-[1.5] mb-4 text-white flex items-center">
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 mr-3 text-[#E5E7EB]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
          </svg>
          Create Research Report
        </h2>
        <p className="text-[13px] text-[#E5E7EB] mb-6 opacity-80">
          Advanced generation with improved depth, fact verification, and detailed technical analysis. 
          Reports include comprehensive citations, academic references, and thorough examination of your topic.
        </p>
        
        <form onSubmit={handleSubmit(onFormSubmit)} className="space-y-6">
          <div className="group">
            <label htmlFor="topic" className="block text-[13px] font-medium tracking-[0px] leading-[1.5] text-[#E5E7EB] mb-2">Research Topic</label>
            <div className="relative">
              <input 
                type="text" 
                id="topic" 
                className="w-full px-6 py-4 rounded-[8px] bg-black/24 border border-[rgba(255,255,255,0.07)] text-black placeholder-[#1F2937] focus:outline-none focus:border-[#1F2937] focus:ring-1 focus:ring-[#1F2937]/50 transition-all duration-150 font-medium tracking-[0px] leading-[1.5]"
                placeholder="Enter your research topic..." 
                {...register('topic')}
              />
            </div>
            {errors.topic && (
              <p className="mt-1.5 text-xs text-[#E5E7EB] font-medium tracking-[0px] leading-[1.5]">{errors.topic.message}</p>
            )}
          </div>
          
          <div className="group">
            <label htmlFor="reportLength" className="block text-[13px] font-medium tracking-[0px] leading-[1.5] text-[#FFFFFF] mb-2">Report Length</label>
            <div className="relative">
              <select 
                id="reportLength" 
                className="w-full appearance-none px-6 py-4 rounded-[8px] bg-black/24 border border-[rgba(255,255,255,0.07)] text-black placeholder-[#1F2937] focus:outline-none focus:border-[#1F2937] focus:ring-1 focus:ring-[#1F2937]/50 transition-all duration-150 font-medium tracking-[0px] leading-[1.5]"
                {...register('reportLength')}
                onChange={handleReportLengthChange}
              >
                <option value="5">Brief (~2,750 words / 5 pages) - Key insights</option>
                <option value="7">Full (~5,800 words / 7 pages) - Full-length, high-density analysis</option>
                <option value="10">Extended (~8,300 words / 10 pages) - In-depth research</option>
                <option value="14">Maximum Depth (~11,600 words / 14 pages) - Complete academic depth</option>
                <option value="custom">Custom Length</option>
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-4 text-[#E5E7EB]">
                <svg className="fill-current h-4 w-4" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">
                  <path d="M9.293 12.95l.707.707L15.657 8l-1.414-1.414L10 10.828 5.757 6.586 4.343 8z" />
                </svg>
              </div>
            </div>
          </div>
          
          {showCustomLength && (
            <div className="group">
              <label htmlFor="customLength" className="block text-[13px] font-medium tracking-[0px] leading-[1.5] text-[#E5E7EB] mb-2">Custom Word Count</label>
              <div className="relative flex items-center">
                <input 
                  type="number" 
                  id="customLength" 
                  className="w-full px-6 py-4 rounded-[8px] bg-black/24 border border-[rgba(255,255,255,0.07)] text-black placeholder-[#1F2937] focus:outline-none focus:border-[#1F2937] focus:ring-1 focus:ring-[#1F2937]/50 transition-all duration-150 font-medium tracking-[0px] leading-[1.5]"
                  placeholder="Enter word count..."
                  min="500"
                  max="10000"
                  step="500"
                  {...register('customLength')}
                />
                <span className="ml-3 text-[#E5E7EB] absolute right-6">words</span>
              </div>
              <p className="mt-1.5 text-[11px] text-[#E5E7EB] font-medium tracking-[0px] leading-[1.5]">Limit: 500-10,000 words</p>
            </div>
          )}
          
          <div className="group">
            <label htmlFor="additionalRequirements" className="block text-[13px] font-medium tracking-[0px] leading-[1.5] text-[#E5E7EB] mb-2">Additional Requirements (Optional)</label>
            <div className="relative">
              <textarea 
                id="additionalRequirements" 
                rows={4} 
                className="w-full px-6 py-4 rounded-[8px] bg-black/24 border border-[rgba(255,255,255,0.07)] text-black placeholder-[#1F2937] focus:outline-none focus:border-[#1F2937] focus:ring-1 focus:ring-[#1F2937]/50 transition-all duration-150 font-medium tracking-[0px] leading-[1.5]"
                placeholder="Target focus (ex: diagrams, ethics, post-2024, prioritize 2025 updates)" 
                {...register('additionalRequirements')}
              ></textarea>
            </div>
          </div>
          
          <div className="flex items-start py-2">
            <div className="flex items-center h-5">
              <input 
                id="includeReferences" 
                type="checkbox" 
                className="h-4 w-4 text-[#1F2937] border-[rgba(255,255,255,0.07)] rounded-sm focus:ring-[#1F2937]/50 focus:ring-offset-0 focus:ring-offset-transparent bg-black/24 focus:outline-none transition-colors duration-150"
                {...register('includeReferences')}
              />
            </div>
            <label htmlFor="includeReferences" className="ml-2 block text-[13px] font-medium tracking-[0px] leading-[1.5] text-[#E5E7EB]">
              Include citations and references section
            </label>
          </div>
          
          {/* Advanced Options Toggle */}
          <div className="flex items-start justify-between pt-4 pb-2 border-t border-[rgba(255,255,255,0.07)]">
            <span className="text-[14px] font-medium text-[#E5E7EB] flex items-center">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              Advanced Options
            </span>
            <button 
              type="button"
              onClick={() => setShowAdvancedOptions(!showAdvancedOptions)}
              className="text-[12px] text-[#9CA3AF] hover:text-[#E5E7EB] transition-colors duration-150"
            >
              {showAdvancedOptions ? 'Hide' : 'Show'}
            </button>
          </div>
          
          {/* Advanced Options Panel */}
          {showAdvancedOptions && (
            <div className="pt-2 pb-4 space-y-4 bg-black/10 rounded-[8px] p-4">
              {/* Fact Verification Toggle */}
              <div className="flex items-start">
                <div className="flex items-center h-5">
                  <input 
                    id="enableFactVerification" 
                    type="checkbox" 
                    className="h-4 w-4 text-[#1F2937] border-[rgba(255,255,255,0.07)] rounded-sm focus:ring-[#1F2937]/50 focus:ring-offset-0 focus:ring-offset-transparent bg-black/24 focus:outline-none transition-colors duration-150"
                    {...register('enableFactVerification')}
                  />
                </div>
                <div className="ml-2">
                  <label htmlFor="enableFactVerification" className="block text-[13px] font-medium tracking-[0px] leading-[1.5] text-[#E5E7EB]">
                    Enable Fact Verification
                  </label>
                  <p className="text-[11px] text-[#9CA3AF]">
                    Verify facts by searching and cross-referencing information during research generation
                  </p>
                </div>
              </div>
              
              {/* Verification Level Selector - Show only if fact verification is enabled */}
              {enableFactVerification && (
                <div className="group pl-6 border-l-2 border-[rgba(255,255,255,0.07)]">
                  <label htmlFor="verificationLevel" className="block text-[13px] font-medium tracking-[0px] leading-[1.5] text-[#E5E7EB] mb-2">
                    Verification Level
                  </label>
                  <div className="relative">
                    <select 
                      id="verificationLevel" 
                      className="w-full appearance-none px-4 py-2 rounded-[8px] bg-black/24 border border-[rgba(255,255,255,0.07)] text-black placeholder-[#1F2937] focus:outline-none focus:border-[#1F2937] focus:ring-1 focus:ring-[#1F2937]/50 transition-all duration-150 text-[13px] font-medium tracking-[0px] leading-[1.5]"
                      {...register('verificationLevel')}
                    >
                      <option value="low">Low - Faster, basic verification</option>
                      <option value="medium">Medium - Balanced verification</option>
                      <option value="high">High - Thorough, comprehensive verification</option>
                    </select>
                    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-4 text-[#1F2937]">
                      <svg className="fill-current h-3 w-3" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20">
                        <path d="M9.293 12.95l.707.707L15.657 8l-1.414-1.414L10 10.828 5.757 6.586 4.343 8z" />
                      </svg>
                    </div>
                  </div>
                  <p className="mt-1 text-[11px] text-[#9CA3AF]">
                    Higher verification levels increase accuracy but may take longer
                  </p>
                </div>
              )}
            </div>
          )}
          
          <div className="pt-8">
            <button 
              type="submit" 
              disabled={isSubmitting}
              className="w-full bg-gradient-to-b from-[#E5E7EB] to-[#9CA3AF] text-white font-medium tracking-[0px] leading-[1.5] py-4 px-6 rounded-[8px] transition-all duration-150 ease-in-out transform hover:scale-[1.02] hover:shadow-lg hover:shadow-black/10 focus:outline-none focus:ring-1 focus:ring-[#1F2937]/50 shadow-[0_2px_10px_rgba(0,0,0,0.1)] flex items-center justify-center disabled:opacity-70 disabled:cursor-not-allowed disabled:transform-none"
            >
              {isSubmitting ? (
                <>
                  <svg className="animate-spin -ml-1 mr-3 h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                  <span className="font-medium tracking-[0px]">Generating...</span>
                </>
              ) : (
                <>
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 mr-3 text-black" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                  </svg>
                  <span className="font-medium tracking-[0px] text-black">Generate Research Report</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
