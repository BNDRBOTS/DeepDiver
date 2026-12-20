import { useState, useEffect } from 'react';
import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';

export function usePurchase() {
  const [purchased, setPurchased] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const { toast } = useToast();

  // Check purchase status on load
  useEffect(() => {
    const checkPurchaseStatus = async () => {
      try {
        const response = await apiRequest('GET', '/api/purchase-status', {});
        const data = await response.json();
        setPurchased(data.purchased);
        setIsLoading(false);
      } catch (error) {
        console.error('Error checking purchase status:', error);
        setPurchased(false);
        setIsLoading(false);
      }
    };

    checkPurchaseStatus();
  }, []);

  // Handle successful purchase
  const handlePurchase = () => {
    setPurchased(true);
  };

  // Reset purchase (for testing)
  const resetPurchase = async () => {
    try {
      setIsLoading(true);
      const response = await apiRequest('POST', '/api/reset-purchase', {});
      const data = await response.json();
      
      if (data.success) {
        setPurchased(false);
        toast({
          title: 'Purchase Reset',
          description: 'Your purchase status has been reset.',
        });
      }
    } catch (error) {
      console.error('Error resetting purchase:', error);
      toast({
        title: 'Error',
        description: 'Failed to reset purchase status.',
        variant: 'destructive',
      });
    } finally {
      setIsLoading(false);
    }
  };

  return {
    purchased,
    isLoading,
    handlePurchase,
    resetPurchase,
  };
}
