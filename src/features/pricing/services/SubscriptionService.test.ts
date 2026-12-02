import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  getUserId: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock('@/shared/utils/supabase', () => ({
  supabase: { rpc: mocks.rpc, functions: { invoke: mocks.invoke } },
}));
vi.mock('@/features/auth/services/authService', () => ({
  authService: { getUserId: mocks.getUserId },
}));

import { subscriptionService } from './subscriptionService';

interface RpcReturns {
  row?: Record<string, unknown> | null;
  access?: { has_access: boolean; tier: string; reason: string };
  promoUntil?: string | null;
}

function wireRpc({ row = null, access, promoUntil = null }: RpcReturns) {
  mocks.rpc.mockImplementation((fn: string) => {
    if (fn === 'get_or_create_subscription') {
      return Promise.resolve({ data: row, error: null });
    }
    if (fn === 'resolve_user_access') {
      return Promise.resolve({
        data: access ? [access] : [],
        error: null,
      });
    }
    if (fn === 'get_my_promo_membership_until') {
      return Promise.resolve({ data: promoUntil, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getUserId.mockResolvedValue('user-1');
});

describe('subscriptionService.getSubscriptionStatus', () => {
  it('active discipline sub → tier discipline, hasAccess true', async () => {
    wireRpc({
      row: {
        plan: 'discipline',
        status: 'active',
        access_type: 'subscription',
        current_period_end: '2026-11-14T18:30:00Z',
        billing_cycle: 'monthly',
        razorpay_subscription_id: 'sub_abc',
      },
      access: { has_access: true, tier: 'discipline', reason: 'sub_active' },
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.plan).toBe('discipline');
    expect(result.hasAccess).toBe(true);
    expect(result.accessReason).toBe('sub_active');
    expect(result.billingCycle).toBe('monthly');
  });

  it('cancelled-but-active → tier discipline, hasAccess true', async () => {
    wireRpc({
      row: {
        plan: 'discipline',
        status: 'cancelled',
        access_type: 'subscription',
        current_period_end: '2026-11-14T18:30:00Z',
        billing_cycle: 'monthly',
      },
      access: {
        has_access: true,
        tier: 'discipline',
        reason: 'cancelled_but_active',
      },
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.plan).toBe('discipline');
    expect(result.hasAccess).toBe(true);
    expect(result.status).toBe('cancelled');
  });

  it('expired one-time → free, hasAccess false', async () => {
    wireRpc({
      row: {
        plan: 'discipline',
        status: 'active',
        access_type: 'one_time',
        current_period_end: '2026-10-01T00:00:00Z',
      },
      access: { has_access: false, tier: 'free', reason: 'one_time_expired' },
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.plan).toBe('free');
    expect(result.hasAccess).toBe(false);
    expect(result.accessReason).toBe('one_time_expired');
  });

  it('legacy beta_pro with future beta window → discipline', async () => {
    wireRpc({
      row: { plan: 'free', status: 'active', access_type: 'subscription' },
      access: { has_access: true, tier: 'discipline', reason: 'beta_active' },
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.plan).toBe('discipline');
    expect(result.hasAccess).toBe(true);
  });

  it('no subscription row → free', async () => {
    wireRpc({
      row: null,
      access: { has_access: false, tier: 'free', reason: 'no_record' },
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.plan).toBe('free');
    expect(result.hasAccess).toBe(false);
  });

  it('promo_active (gym premium, no sub row) → tier premium, hasAccess true', async () => {
    // resolve_user_access returns this shape when a user has no active
    // subscription but promo_redemptions.premium_until > now().
    wireRpc({
      row: {
        plan: 'free',
        status: 'active',
        access_type: 'subscription',
        current_period_end: null,
        billing_cycle: null,
        razorpay_subscription_id: null,
      },
      access: { has_access: true, tier: 'premium', reason: 'promo_active' },
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.plan).toBe('premium');
    expect(result.hasAccess).toBe(true);
    expect(result.isPremium).toBe(true);
    expect(result.accessReason).toBe('promo_active');
  });

  it('promo_expired (gym access ended, no sub row) → free', async () => {
    wireRpc({
      row: {
        plan: 'free',
        status: 'active',
        access_type: 'subscription',
        current_period_end: null,
        billing_cycle: null,
        razorpay_subscription_id: null,
      },
      access: { has_access: false, tier: 'free', reason: 'promo_expired' },
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.plan).toBe('free');
    expect(result.hasAccess).toBe(false);
    expect(result.accessReason).toBe('promo_expired');
  });

  it('RPC error → returns safe fallback', async () => {
    mocks.getUserId.mockResolvedValue('user-1');
    mocks.rpc.mockRejectedValue(new Error('network down'));

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.plan).toBe('free');
    expect(result.hasAccess).toBe(false);
    expect(result.status).toBe('error');
  });

  // ─── Stacking display tests (continuity: GREATEST) ───────────────────

  it('promo remainder extends effectivePeriodEnd when sub ends first', async () => {
    wireRpc({
      row: {
        plan: 'premium',
        status: 'active',
        access_type: 'subscription',
        current_period_end: '2026-12-15T00:00:00Z',
        billing_cycle: 'monthly',
        razorpay_subscription_id: 'sub_abc',
      },
      access: { has_access: true, tier: 'premium', reason: 'sub_active' },
      promoUntil: '2026-12-25T00:00:00Z',
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.effectiveStatus).toBe('sub_active');
    // Promo end (Dec 25) > sub end (Dec 15) → promo wins for display.
    expect(result.effectivePeriodEnd).toBe('2026-12-25T00:00:00Z');
    expect(result.hasAccess).toBe(true);
  });

  it('sub period end wins when longer than promo remainder', async () => {
    wireRpc({
      row: {
        plan: 'premium',
        status: 'active',
        access_type: 'subscription',
        current_period_end: '2027-01-15T00:00:00Z',
        billing_cycle: 'monthly',
        razorpay_subscription_id: 'sub_abc',
      },
      access: { has_access: true, tier: 'premium', reason: 'sub_active' },
      promoUntil: '2026-12-25T00:00:00Z',
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.effectiveStatus).toBe('sub_active');
    expect(result.effectivePeriodEnd).toBe('2027-01-15T00:00:00Z');
  });

  it('paid sub without promo → effectivePeriodEnd = currentPeriodEnd', async () => {
    wireRpc({
      row: {
        plan: 'discipline',
        status: 'active',
        access_type: 'subscription',
        current_period_end: '2026-12-15T00:00:00Z',
        billing_cycle: 'monthly',
        razorpay_subscription_id: 'sub_xyz',
      },
      access: { has_access: true, tier: 'discipline', reason: 'sub_active' },
      promoUntil: null,
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.effectivePeriodEnd).toBe('2026-12-15T00:00:00Z');
  });

  it('no regression: hasAccess stays true when paid sub + active promo coexist', async () => {
    wireRpc({
      row: {
        plan: 'premium',
        status: 'active',
        access_type: 'subscription',
        current_period_end: '2026-12-15T00:00:00Z',
      },
      access: { has_access: true, tier: 'premium', reason: 'sub_active' },
      promoUntil: '2026-12-25T00:00:00Z',
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.hasAccess).toBe(true);
    expect(result.plan).toBe('premium');
    // The subscription reason wins — resolve_user_access already prefers it.
    expect(result.accessReason).toBe('sub_active');
  });

  // ─── Stacking display tests (continuity: GREATEST) ───────────────────

  it('promo remainder extends effectivePeriodEnd when sub ends first', async () => {
    wireRpc({
      row: {
        plan: 'premium',
        status: 'active',
        access_type: 'subscription',
        current_period_end: '2026-12-15T00:00:00Z',
        billing_cycle: 'monthly',
        razorpay_subscription_id: 'sub_abc',
      },
      access: { has_access: true, tier: 'premium', reason: 'sub_active' },
      promoUntil: '2026-12-25T00:00:00Z',
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.effectiveStatus).toBe('sub_active');
    // Promo end (Dec 25) > sub end (Dec 15) → promo wins for display.
    expect(result.effectivePeriodEnd).toBe('2026-12-25T00:00:00Z');
    expect(result.hasAccess).toBe(true);
  });

  it('sub period end wins when longer than promo remainder', async () => {
    wireRpc({
      row: {
        plan: 'premium',
        status: 'active',
        access_type: 'subscription',
        current_period_end: '2027-01-15T00:00:00Z',
        billing_cycle: 'monthly',
        razorpay_subscription_id: 'sub_abc',
      },
      access: { has_access: true, tier: 'premium', reason: 'sub_active' },
      promoUntil: '2026-12-25T00:00:00Z',
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.effectiveStatus).toBe('sub_active');
    expect(result.effectivePeriodEnd).toBe('2027-01-15T00:00:00Z');
  });

  it('paid sub without promo → effectivePeriodEnd = currentPeriodEnd', async () => {
    wireRpc({
      row: {
        plan: 'discipline',
        status: 'active',
        access_type: 'subscription',
        current_period_end: '2026-12-15T00:00:00Z',
        billing_cycle: 'monthly',
        razorpay_subscription_id: 'sub_xyz',
      },
      access: { has_access: true, tier: 'discipline', reason: 'sub_active' },
      promoUntil: null,
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.effectivePeriodEnd).toBe('2026-12-15T00:00:00Z');
  });

  it('no regression: hasAccess stays true when paid sub + active promo coexist', async () => {
    wireRpc({
      row: {
        plan: 'premium',
        status: 'active',
        access_type: 'subscription',
        current_period_end: '2026-12-15T00:00:00Z',
      },
      access: { has_access: true, tier: 'premium', reason: 'sub_active' },
      promoUntil: '2026-12-25T00:00:00Z',
    });

    const result = await subscriptionService.getSubscriptionStatus();
    expect(result.hasAccess).toBe(true);
    expect(result.plan).toBe('premium');
    // The subscription reason wins — resolve_user_access already prefers it.
    expect(result.accessReason).toBe('sub_active');
  });
  describe('subscriptionService.startCheckout — guard integration', () => {
  it('returns status 409 when resolve_purchase_guard blocks', async () => {
    mocks.invoke.mockRejectedValue({
      name: 'FunctionsHttpError',
      message: 'edge function error',
      context: new Response(
        JSON.stringify({ error: 'You already have an active subscription.' }),
        { status: 409, headers: { 'content-type': 'application/json' } },
      ),
    });

    const result = await subscriptionService.startCheckout('discipline', 'monthly');
    expect(result.status).toBe(409);
    expect(result.subscriptionId).toBeNull();
    expect(result.error).toContain('already have an active subscription');
  });

  it('proceeds when guard allows', async () => {
    mocks.invoke.mockResolvedValue({
      data: {
        subscription_id: 'sub_xyz',
        razorpay_key_id: 'rzp_test',
        short_url: 'https://rzp.io/l/example',
      },
      error: null,
    });

    const result = await subscriptionService.startCheckout('discipline', 'monthly');
    expect(result.status).toBe(200);
    expect(result.subscriptionId).toBe('sub_xyz');
    expect(result.error).toBeNull();
  });
});
describe('subscriptionService.startCheckout — guard integration', () => {
  it('returns status 409 when resolve_purchase_guard blocks', async () => {
    mocks.invoke.mockRejectedValue({
      name: 'FunctionsHttpError',
      message: 'edge function error',
      context: new Response(
        JSON.stringify({
          error: 'You already have an active subscription.',
          error_code: 'duplicate_subscription',
        }),
        { status: 409, headers: { 'content-type': 'application/json' } },
      ),
    });

    const result = await subscriptionService.startCheckout('discipline', 'monthly');
    expect(result.status).toBe(409);
    expect(result.subscriptionId).toBeNull();
    expect(result.error).toContain('already have an active subscription');
  });

  it('proceeds when guard allows', async () => {
    mocks.invoke.mockResolvedValue({
      data: {
        subscription_id: 'sub_xyz',
        razorpay_key_id: 'rzp_test',
        short_url: 'https://rzp.io/l/example',
      },
      error: null,
    });

    const result = await subscriptionService.startCheckout('discipline', 'monthly');
    expect(result.status).toBe(200);
    expect(result.subscriptionId).toBe('sub_xyz');
    expect(result.error).toBeNull();
  });
});
});