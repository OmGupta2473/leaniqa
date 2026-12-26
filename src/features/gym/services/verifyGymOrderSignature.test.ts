import { describe, expect, it } from 'vitest';
import { verifyGymOrderSignature, verifyRazorpaySubscriptionSignature } from '../../../../supabase/functions/_shared/verifyGymOrderSignature';

async function sign(message: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('Gym one-time payment signature', () => {
  it('accepts order_id|payment_id signed with the Razorpay secret', async () => {
    const signature = await sign('order_123|pay_456', 'test-secret');
    await expect(verifyGymOrderSignature('order_123', 'pay_456', signature, 'test-secret')).resolves.toBe(true);
  });

  describe('Razorpay subscription payment signature', () => {
    it('accepts payment_id|subscription_id', async () => {
      const signature = await sign('pay_456|sub_123', 'test-secret');
      await expect(verifyRazorpaySubscriptionSignature('pay_456', 'sub_123', signature, 'test-secret')).resolves.toBe(true);
    });
    it('rejects an order formula or modified ids', async () => {
      const signature = await sign('pay_456|sub_123', 'test-secret');
      await expect(verifyRazorpaySubscriptionSignature('sub_123', 'pay_456', signature, 'test-secret')).resolves.toBe(false);
    });
  });
  it('rejects modified order, payment, signature, or secret', async () => {
    const signature = await sign('order_123|pay_456', 'test-secret');
    await expect(verifyGymOrderSignature('order_other', 'pay_456', signature, 'test-secret')).resolves.toBe(false);
    await expect(verifyGymOrderSignature('order_123', 'pay_other', signature, 'test-secret')).resolves.toBe(false);
    await expect(verifyGymOrderSignature('order_123', 'pay_456', signature, 'wrong-secret')).resolves.toBe(false);
  });
});
