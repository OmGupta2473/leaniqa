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

/**
 * Razorpay appends .razorpay-container to <body> with position:fixed.
 * Per CSS spec, position:fixed positions relative to the nearest ancestor
 * that has transform / filter / perspective / will-change:transform.
 * If html, body, or #root has any of those (framer-motion page transitions,
 * CSS resets with translateZ(0), etc.), the modal gets clipped to that
 * ancestor's box — exactly the "small box top-left" mobile symptom.
 *
 * Temporarily clear transform on those ancestors while the checkout is
 * open, then restore on dismiss/close. Also close any open <dialog> so
 * the modal doesn't inherit a top-layer stacking context.
 */
function neutralizeAncestorTransforms(): () => void {
  const targets: HTMLElement[] = [
    document.documentElement,
    document.body,
    document.getElementById('root'),
  ].filter((el): el is HTMLElement => el !== null);

  const saved: Array<{ el: HTMLElement; prev: string | null }> = [];
  for (const el of targets) {
    const cs = getComputedStyle(el);
    if (cs.transform && cs.transform !== 'none') {
      saved.push({ el, prev: el.style.transform || null });
      el.style.setProperty('transform', 'none', 'important');
    }
  }
  return () => {
    for (const { el, prev } of saved) {
      if (prev === null) el.style.removeProperty('transform');
      else el.style.transform = prev;
    }
  };
}

function closeOpenDialogs(): void {
  document
    .querySelectorAll<HTMLDialogElement>('dialog[open]')
    .forEach((dialog) => {
      try {
        dialog.close();
      } catch {
        /* ignore */
      }
    });
}

// Preload Razorpay checkout script as soon as this module is imported so
// the first button click opens Razorpay synchronously from the gesture
// handler (avoids mobile-Safari popup/gesture loss on cold script load).
void loadCheckout().catch(() => {
  /* the click handler retries via loadCheckout() */
});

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
  closeOpenDialogs();
  const restore = neutralizeAncestorTransforms();
  await loadCheckout();
  const Checkout = window.Razorpay;
  if (!Checkout) {
    restore();
    throw new Error('Razorpay checkout did not initialize.');
  }
  const checkout = new Checkout({
    key: order.razorpay_key_id,
    order_id: order.order_id,
    amount: order.amount,
    currency: order.currency,
    name: 'Leaniqa Gym',
    description: 'Gym access for one month',
    theme: { color: '#D4FF00' },
    handler: async (response: RazorpayResponse) => {
      restore();
      handlers.onConfirming();
      const result = await gymService.verifyOneTimePayment(response);
      if (result.ok) handlers.onVerified();
      else handlers.onError(result.message);
    },
    modal: {
      ondismiss: () => {
        restore();
        handlers.onDismiss();
      },
    },
  });
  checkout.open();
}

export async function openGymSubscriptionCheckout(
  subscription: { subscription_id: string; razorpay_key_id: string | null },
  handlers: { onConfirming(): void; onVerified(): void; onError(message: string): void; onDismiss(): void },
): Promise<void> {
  if (!subscription.razorpay_key_id) throw new Error('Razorpay checkout did not initialize.');
  closeOpenDialogs();
  const restore = neutralizeAncestorTransforms();
  await loadCheckout();
  const Checkout = window.Razorpay;
  if (!Checkout) {
    restore();
    throw new Error('Razorpay checkout did not initialize.');
  }
  const checkout = new Checkout({
    key: subscription.razorpay_key_id,
    subscription_id: subscription.subscription_id,
    name: 'Leaniqa Gym',
    description: 'Gym monthly subscription',
    theme: { color: '#D4FF00' },
    handler: async (response: RazorpaySubscriptionResponse) => {
      restore();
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
    modal: {
      ondismiss: () => {
        restore();
        handlers.onDismiss();
      },
    },
  });
  checkout.open();
}
