import { useState, useEffect } from 'react';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';

interface ApiKeysState {
  openaiApiKey: string;
  lemonSqueezyApiKey: string;
  lemonSqueezyStoreId: string;
  lemonSqueezyVariantId: string;
}

export function useApiKeys() {
  const [apiKeysReady, setApiKeysReady] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const { toast } = useToast();

  // Check if API keys are configured on load
  useEffect(() => {
    const checkApiKeys = async () => {
      try {
        const response = await apiRequest('GET', '/api/keys/status', {});
        const data = await response.json();
        setApiKeysReady(data.configured);
        setIsLoading(false);
      } catch (error) {
        console.error('Error checking API keys:', error);
        setApiKeysReady(false);
        setIsLoading(false);
      }
    };

    checkApiKeys();
  }, []);

  // Save API keys to the server
  const saveApiKeys = async (keys: ApiKeysState) => {
    try {
      setIsLoading(true);
      const response = await apiRequest('POST', '/api/keys/setup', keys);
      const data = await response.json();
      
      if (data.success) {
        setApiKeysReady(true);
        toast({
          title: 'API Keys Saved',
          description: 'Your API keys have been configured successfully.',
        });
      } else {
        throw new Error(data.message || 'Failed to save API keys');
      }
    } catch (error) {
      console.error('Error saving API keys:', error);
      toast({
        title: 'Error Saving Keys',
        description: error instanceof Error ? error.message : 'An unknown error occurred',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  return {
    apiKeysReady,
    isLoading,
    saveApiKeys,
  };
}
