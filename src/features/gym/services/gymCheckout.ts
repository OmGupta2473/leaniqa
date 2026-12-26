import { gymService, type GymOneTimeOrder } from './gymService';
import { supabase } from '@/shared/utils/supabase';

interface RazorpayResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}
interface RazorpaySubscriptionResponse {
  razorpay_payment_id: string;
  razorpay_subscription_id: string;
  razorpay_signature: string;
}
interface RazorpayInstance { open(): void; }
interface RazorpayConstructor { new(options: Record<string, unknown>): RazorpayInstance; }
declare global { interface Window { Razorpay?: RazorpayConstructor; } }


let scriptPromise: Promise<void> | null = null;
function loadCheckout(): Promise<void> {
  if (window.Razorpay) return Promise.resolve();
  if (!scriptPromise) scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => window.Razorpay ? resolve() : reject(new Error('Razorpay checkout did not initialize.'));
    script.onerror = () => { scriptPromise = null; reject(new Error('Could not load Razorpay checkout. Check your connection.')); };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export async function openGymOneTimeCheckout(
  order: GymOneTimeOrder,
  handlers: { onConfirming(): void; onVerified(): void; onError(message: string): void; onDismiss(): void },
): Promise<void> {
  await loadCheckout();
  const Checkout = window.Razorpay;
  if (!Checkout) throw new Error('Razorpay checkout did not initialize.');
  const checkout = new Checkout({
    key: order.razorpay_key_id,
    order_id: order.order_id,
    amount: order.amount,
    currency: order.currency,
    name: 'Leaniqa Gym',
    description: 'Gym access for one month',
    theme: { color: '#D4FF00' },
    handler: async (response: RazorpayResponse) => {
      handlers.onConfirming();
      const result = await gymService.verifyOneTimePayment(response);
      if (result.ok) handlers.onVerified();
      else handlers.onError(result.message);
    },
    modal: { ondismiss: handlers.onDismiss },
  });
  checkout.open();
}

export async function openGymSubscriptionCheckout(
  subscription: { subscription_id: string; razorpay_key_id: string | null },
  handlers: { onConfirming(): void; onVerified(): void; onError(message: string): void; onDismiss(): void },
): Promise<void> {
  if (!subscription.razorpay_key_id) throw new Error('Razorpay checkout did not initialize.');
  await loadCheckout();
  const Checkout = window.Razorpay;
  if (!Checkout) throw new Error('Razorpay checkout did not initialize.');
  const checkout = new Checkout({
    key: subscription.razorpay_key_id,
    subscription_id: subscription.subscription_id,
    name: 'Leaniqa Gym',
    description: 'Gym monthly subscription',
    theme: { color: '#D4FF00' },
    handler: async (response: RazorpaySubscriptionResponse) => {
      handlers.onConfirming();
      const { error } = await supabase.functions.invoke('verify-razorpay-payment', {
        body: {
          type: 'subscription',
          payment_id: response.razorpay_payment_id,
          subscription_id: response.razorpay_subscription_id,
          signature: response.razorpay_signature,
        },
      });
      if (error) handlers.onError(error.message ?? 'Payment verification failed');
      else handlers.onVerified();
    },
    modal: { ondismiss: handlers.onDismiss },
  });
  checkout.open();
}
