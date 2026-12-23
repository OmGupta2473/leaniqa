import { describe, expect, it, vi } from 'vitest';
import { routeGymOneTimeOrder } from '../../../../supabase/functions/_shared/gymOneTimeWebhookRoute';

describe('Gym one-time webhook routing', () => {
  it('handles mapped Gym order ids before any personal-plan fallback', async () => {
    const lookup = vi.fn(async (id: string) => id === 'order_gym');
    const gym = vi.fn(async () => 'gym-payment');
    const personal = vi.fn(async () => 'personal-payment');
    await expect(routeGymOneTimeOrder('order_gym', lookup, gym, personal)).resolves.toBe('gym-payment');
    expect(gym).toHaveBeenCalledOnce();
    expect(personal).not.toHaveBeenCalled();
  });
  it('keeps unmapped orders on the existing personal webhook path', async () => {
    const personal = vi.fn(async () => 'personal-payment');
    await expect(routeGymOneTimeOrder('order_personal', async () => false, async () => 'gym-payment', personal)).resolves.toBe('personal-payment');
    expect(personal).toHaveBeenCalledOnce();
  });
});
