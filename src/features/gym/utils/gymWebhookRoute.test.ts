import { describe, expect, it, vi } from 'vitest';
import { routeSubscriptionWebhook } from '../../../../supabase/functions/_shared/gymWebhookRoute';

describe('Razorpay webhook routing', () => {
  it('routes new type=gym subscription notes', async () => {
    const gymHandler = vi.fn(async () => 'gym');
    const personalHandler = vi.fn(async () => 'personal');
    await expect(routeSubscriptionWebhook({ type: 'gym', gym_id: 'gym-1', owner_id: 'owner-1' }, gymHandler, personalHandler)).resolves.toBe('gym');
    expect(gymHandler).toHaveBeenCalledOnce();
    expect(personalHandler).not.toHaveBeenCalled();
  });
  it('routes gym notes first and never invokes the personal provision handler', async () => {
    const gymHandler = vi.fn(async () => 'gym');
    const provisionSubscription = vi.fn(async () => 'personal');
    const result = await routeSubscriptionWebhook(
      { kind: 'gym', gym_id: 'gym-1' }, gymHandler, provisionSubscription,
    );
    expect(result).toBe('gym');
    expect(gymHandler).toHaveBeenCalledOnce();
    expect(provisionSubscription).not.toHaveBeenCalled();
  });

  it('preserves personal subscription routing for non-gym notes', async () => {
    const gymHandler = vi.fn(async () => 'gym');
    const personalHandler = vi.fn(async () => 'personal');
    await expect(routeSubscriptionWebhook({ lean_iqa_user_id: 'u1' }, gymHandler, personalHandler)).resolves.toBe('personal');
    expect(gymHandler).not.toHaveBeenCalled();
    expect(personalHandler).toHaveBeenCalledOnce();
  });
});
