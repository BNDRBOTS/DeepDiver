import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

const apiKeysSchema = z.object({
  openaiApiKey: z.string().min(1, 'OpenAI API key is required'),
  lemonSqueezyApiKey: z.string().min(1, 'Lemon Squeezy API key is required'),
  lemonSqueezyStoreId: z.string().min(1, 'Store ID is required'),
  lemonSqueezyVariantId: z.string().min(1, 'Variant ID is required'),
});

type ApiKeysFormData = z.infer<typeof apiKeysSchema>;

interface KeysSetupSectionProps {
  onSubmit: (data: ApiKeysFormData) => void;
}

export default function KeysSetupSection({ onSubmit }: KeysSetupSectionProps) {
  const [visibleFields, setVisibleFields] = useState<Record<string, boolean>>({
    openaiApiKey: false,
    lemonSqueezyApiKey: false,
  });

  const { register, handleSubmit, formState: { errors } } = useForm<ApiKeysFormData>({
    resolver: zodResolver(apiKeysSchema),
  });

  const toggleFieldVisibility = (field: string) => {
    setVisibleFields(prev => ({
      ...prev,
      [field]: !prev[field],
    }));
  };

  return (
    <section className="bg-white dark:bg-neutral-800 rounded-lg shadow-md overflow-hidden mb-4">
      <div className="p-6">
        <div className="flex items-start space-x-4">
          <div className="flex-shrink-0 bg-yellow-100 dark:bg-yellow-900/50 p-3 rounded-full">
            <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6 text-yellow-600 dark:text-yellow-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
            </svg>
          </div>
          <div className="flex-1 min-w-0">
            <h2 className="text-xl font-semibold text-neutral-800 dark:text-white mb-2">Configure API Keys</h2>
            <p className="text-neutral-600 dark:text-neutral-300 mb-4">Complete the setup by adding your API keys to enable all functionality.</p>
            
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
              <div>
                <label htmlFor="openaiApiKey" className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">OpenAI API Key</label>
                <div className="relative">
                  <input 
                    type={visibleFields.openaiApiKey ? "text" : "password"} 
                    id="openaiApiKey" 
                    className="w-full px-4 py-2.5 rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-700 text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-primary focus:border-transparent pr-10"
                    placeholder="sk-..." 
                    {...register('openaiApiKey')}
                  />
                  <button 
                    type="button" 
                    className="absolute inset-y-0 right-0 px-3 flex items-center text-neutral-500"
                    onClick={() => toggleFieldVisibility('openaiApiKey')}
                  >
                    {visibleFields.openaiApiKey ? (
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                      </svg>
                    ) : (
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
                {errors.openaiApiKey && (
                  <p className="mt-1 text-xs text-red-500">{errors.openaiApiKey.message}</p>
                )}
                <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                  Get your key from the <a href="https://platform.openai.com/account/api-keys" target="_blank" rel="noreferrer" className="text-primary hover:text-primary-600 dark:hover:text-primary-400">OpenAI dashboard</a>
                </p>
              </div>
              
              <div>
                <label htmlFor="lemonSqueezyApiKey" className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">Lemon Squeezy API Key</label>
                <div className="relative">
                  <input 
                    type={visibleFields.lemonSqueezyApiKey ? "text" : "password"} 
                    id="lemonSqueezyApiKey" 
                    className="w-full px-4 py-2.5 rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-700 text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-primary focus:border-transparent pr-10"
                    placeholder="Enter your Lemon Squeezy API key" 
                    {...register('lemonSqueezyApiKey')}
                  />
                  <button 
                    type="button" 
                    className="absolute inset-y-0 right-0 px-3 flex items-center text-neutral-500"
                    onClick={() => toggleFieldVisibility('lemonSqueezyApiKey')}
                  >
                    {visibleFields.lemonSqueezyApiKey ? (
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />
                      </svg>
                    ) : (
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                      </svg>
                    )}
                  </button>
                </div>
                {errors.lemonSqueezyApiKey && (
                  <p className="mt-1 text-xs text-red-500">{errors.lemonSqueezyApiKey.message}</p>
                )}
                <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">From your Lemon Squeezy dashboard under Settings → API</p>
              </div>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="lemonSqueezyStoreId" className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">Store ID</label>
                  <input 
                    type="text" 
                    id="lemonSqueezyStoreId" 
                    className="w-full px-4 py-2.5 rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-700 text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-primary focus:border-transparent"
                    placeholder="Store ID" 
                    {...register('lemonSqueezyStoreId')}
                  />
                  {errors.lemonSqueezyStoreId && (
                    <p className="mt-1 text-xs text-red-500">{errors.lemonSqueezyStoreId.message}</p>
                  )}
                  <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">Find in Stores section</p>
                </div>
                
                <div>
                  <label htmlFor="lemonSqueezyVariantId" className="block text-sm font-medium text-neutral-700 dark:text-neutral-300 mb-1">Variant ID</label>
                  <input 
                    type="text" 
                    id="lemonSqueezyVariantId" 
                    className="w-full px-4 py-2.5 rounded-md border border-neutral-300 dark:border-neutral-600 bg-white dark:bg-neutral-700 text-neutral-900 dark:text-white placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-primary dark:focus:ring-primary focus:border-transparent"
                    placeholder="Variant ID" 
                    {...register('lemonSqueezyVariantId')}
                  />
                  {errors.lemonSqueezyVariantId && (
                    <p className="mt-1 text-xs text-red-500">{errors.lemonSqueezyVariantId.message}</p>
                  )}
                  <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">From your product's variant</p>
                </div>
              </div>
              
              <div className="pt-2">
                <button 
                  type="submit" 
                  className="w-full bg-primary hover:bg-primary-600 text-white font-medium py-3 px-4 rounded-md transition duration-200 focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 dark:focus:ring-offset-neutral-800 flex items-center justify-center"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" />
                  </svg>
                  <span>Save API Keys</span>
                </button>
                <p className="text-center text-xs text-neutral-500 dark:text-neutral-400 mt-2">
                  Your keys will be securely stored in your environment variables
                </p>
              </div>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
}
