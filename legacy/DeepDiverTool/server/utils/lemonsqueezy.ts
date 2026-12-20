interface CheckoutOptions {
  apiKey: string;
  storeId: string;
  variantId: string;
  successUrl: string;
}

// Create a checkout URL for Lemon Squeezy
export async function createCheckout(options: CheckoutOptions): Promise<string> {
  const { apiKey, storeId, variantId, successUrl } = options;
  
  try {
    const response = await fetch('https://api.lemonsqueezy.com/v1/checkouts', {
      method: 'POST',
      headers: {
        'Accept': 'application/vnd.api+json',
        'Content-Type': 'application/vnd.api+json',
        'Authorization': `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        data: {
          type: 'checkouts',
          attributes: {
            store_id: parseInt(storeId),
            variant_id: parseInt(variantId),
            custom_price: null,
            product_options: {
              name: null,
              description: null,
              media: null,
              redirect_url: successUrl,
              receipt_button_text: null,
              receipt_link_url: null,
              receipt_thank_you_note: null,
              enabled_variants: null
            },
            checkout_options: {
              embed: false,
              media: null,
              logo: null,
              desc: null,
              discount: null,
              dark: false,
              subscription_preview: true,
              button_color: null
            },
            checkout_data: {
              email: null,
              name: null,
              billing_address: null,
              tax_number: null,
              discount_code: null,
              custom: null
            },
            expires_at: null
          }
        }
      })
    });
    
    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(`Lemon Squeezy API error: ${JSON.stringify(errorData)}`);
    }
    
    const data = await response.json();
    return data.data.attributes.url;
  } catch (error) {
    console.error('Error creating checkout:', error);
    throw new Error(`Failed to create checkout: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

// Validate a purchase from a webhook
export async function validatePurchase(apiKey: string, webhookData: any): Promise<boolean> {
  try {
    if (!webhookData || !webhookData.data || !webhookData.data.id) {
      return false;
    }
    
    // Verify the order exists in Lemon Squeezy
    const orderId = webhookData.data.id;
    const response = await fetch(`https://api.lemonsqueezy.com/v1/orders/${orderId}`, {
      method: 'GET',
      headers: {
        'Accept': 'application/vnd.api+json',
        'Content-Type': 'application/vnd.api+json',
        'Authorization': `Bearer ${apiKey}`
      }
    });
    
    if (!response.ok) {
      return false;
    }
    
    const orderData = await response.json();
    
    // Check if the order is paid or confirmed
    const status = orderData.data.attributes.status;
    return status === 'paid' || status === 'confirmed';
  } catch (error) {
    console.error('Error validating purchase:', error);
    return false;
  }
}
