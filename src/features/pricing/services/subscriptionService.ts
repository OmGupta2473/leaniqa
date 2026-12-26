import { supabase } from '@/shared/utils/supabase';
import { authService } from '@/features/auth/services/authService';
import { normalizePlan, type PlanId } from '../entitlements';
import { isRecurringPaymentFallback, oneTimeAmountForPurchase, planTypeForPurchase } from '../utils/purchasePlan';

/**
 * Derived from resolve_user_access().reason — the SINGLE source of truth for
 * what the user's access actually is. Any UI that renders "Active / Expired /
 * Cancelling" must use this, never the raw subscriptions.status column, which
 * can be stale relative to a granted promo/beta period.
 */
export type EffectiveStatus =
  | 'sub_active'
  | 'cancelled_but_active'
  | 'one_time_active'
  | 'beta_active'
  | 'promo_active'
  | 'expired'
  | 'none';

export interface SubscriptionStatus {
  isPremium: boolean;
  plan: PlanId;
  status: string;
  currentPeriodEnd: string | null;
  billingCycle: 'monthly' | 'quarterly' | null;
  razorpaySubscriptionId: string | null;
  accessType: 'subscription' | 'one_time';
  hasAccess: boolean;
  accessReason: string;
  /**
   * Display-safe access state. One of:
   *   sub_active / cancelled_but_active / one_time_active — paid period active
   *   beta_active — beta window active
   *   promo_active — grandfathered gym-code premium (no paid sub)
   *   expired — paid period ended and no grant
   *   none — no subscription row
   * Consumers MUST derive labels and badges from this field, not `status`.
   */
  effectiveStatus: EffectiveStatus;
  /**
   * Period end for display. Populated only when the effective status is a
   * paid period (sub_active / cancelled_but_active / one_time_active).
   * Null for beta_active, promo_active, expired, none.
   */
  effectivePeriodEnd: string | null;
}

export interface CheckoutResult {
  subscriptionId: string | null;
  keyId: string | null;
  shortUrl: string | null;
  fallbackOrderId: string | null;
  fallbackAmount: number | null;
  error: string | null;
  /** HTTP status from the edge function, or 0 for network/unknown errors. */
  status: number;
}

export interface OneTimeCheckoutResult {
  orderId: string | null;
  amount: number | null;
  keyId: string | null;
  error: string | null;
  status: number;
}

export interface CancelResult {
  ok: boolean;
  alreadyCancelled: boolean;
  currentPeriodEnd: string | null;
  error: string | null;
}

interface ResolveAccessRow {
  has_access: boolean;
  tier: string;
  reason: string;
}

const EMPTY_STATUS: SubscriptionStatus = {
  isPremium: false,
  plan: 'free',
  status: 'error',
  currentPeriodEnd: null,
  billingCycle: null,
  razorpaySubscriptionId: null,
  accessType: 'subscription',
  hasAccess: false,
  accessReason: 'error',
  effectiveStatus: 'none',
  effectivePeriodEnd: null,
};

/**
 * Pulls status + body from a Supabase FunctionsHttpError. Falls back
 * gracefully when the error came from the network or from JSON parsing.
 */
async function extractFunctionError(
  error: unknown,
): Promise<{ status: number; message: string }> {
  const err = error as {
    name?: string;
    message?: string;
    context?: Response;
  };

  if (err?.name === 'FunctionsHttpError' && err.context) {
    const status = err.context.status ?? 0;
    try {
      const cloned = err.context.clone();
      const body = (await cloned.json()) as { error?: string };
      return { status, message: body?.error || err.message || 'Request failed' };
    } catch {
      return { status, message: err.message || 'Request failed' };
    }
  }

  const message = err?.message ?? 'Unknown error';
  if (/network|fetch/i.test(message)) {
    return { status: 0, message: 'No internet connection' };
  }
  return { status: 0, message };
}

export const subscriptionService = {
  async getSubscriptionStatus(): Promise<SubscriptionStatus> {
    try {
      const userId = await authService.getUserId();

      const [rowRes, accessRes, promoRes] = await Promise.all([
        supabase.rpc('get_or_create_subscription', { p_user_id: userId }),
        supabase.rpc('resolve_user_access', { p_user_id: userId }),
        // Display-only helper. See get_my_promo_membership_until() migration.
        // Never gates access; only feeds effectivePeriodEnd below.
        supabase.rpc('get_my_promo_membership_until'),
      ]);

      if (rowRes.error) throw rowRes.error;
      if (accessRes.error) throw accessRes.error;

      // Promo lookup is optional. A missing RPC (deploy-order gap) or a
      // null response both fall back to no-promo behavior — never surfaces
      // an error state to the caller.
      const promoMembershipUntil: string | null =
        promoRes.error || typeof promoRes.data !== 'string'
          ? null
          : (promoRes.data as string);

      const raw = rowRes.data as Record<string, unknown> | null;
      const accessRows = Array.isArray(accessRes.data)
        ? accessRes.data
        : accessRes.data
        ? [accessRes.data]
        : [];
      const access = (accessRows[0] as ResolveAccessRow | undefined) ?? {
        has_access: false,
        tier: 'free',
        reason: 'no_access_row',
      };

      const plan: PlanId = access.has_access
        ? normalizePlan(access.tier)
        : 'free';

      const currentPeriodEnd =
        typeof raw?.current_period_end === 'string'
          ? (raw.current_period_end as string)
          : null;

      const billingCycle: 'monthly' | 'quarterly' | null =
        raw?.billing_cycle === 'monthly' || raw?.billing_cycle === 'quarterly'
          ? (raw.billing_cycle as 'monthly' | 'quarterly')
          : null;

      const razorpaySubscriptionId =
        typeof raw?.razorpay_subscription_id === 'string'
          ? (raw.razorpay_subscription_id as string)
          : null;

      const accessType: 'subscription' | 'one_time' =
        raw?.access_type === 'one_time' ? 'one_time' : 'subscription';

      const status =
        typeof raw?.status === 'string' ? (raw.status as string) : 'active';

      // Derive the display state strictly from resolve_user_access.reason.
      // Any reason not listed here is treated as expired/none — fail-closed
      // for display, so a future grant reason never accidentally renders as
      // "Active" without a corresponding label.
      const effectiveStatus: EffectiveStatus = (() => {
        switch (access.reason) {
          case 'sub_active': return 'sub_active';
          case 'cancelled_but_active': return 'cancelled_but_active';
          case 'one_time_active': return 'one_time_active';
          case 'beta_active': return 'beta_active';
          case 'promo_active': return 'promo_active';
          case 'no_record': return 'none';
          default: return 'expired';
        }
      })();

      // Only show a period-end date when the effective status is a paid
      // period. `current_period_end` on the raw row is unreliable for
      // beta/promo users (it can be a past date while access is live).
      // Continuity-stacking display: for paid periods, show the later of
      // (current_period_end, promo.membership_until). A user who buys a
      // paid plan while their 1-month promo is still active stays premium
      // continuously — resolve_user_access prefers the sub, and this field
      // surfaces the later end so the promo remainder is not silently
      // dropped from the display.
      //
      // DISPLAY-ONLY. Does not shift Razorpay's renewal clock and does not
      // literally add promo_end + billing_cycle. Literal addition requires
      // a separate access_until column + webhook change (not shipped).
      const effectivePeriodEnd: string | null = (() => {
        if (
          effectiveStatus === 'sub_active' ||
          effectiveStatus === 'cancelled_but_active' ||
          effectiveStatus === 'one_time_active'
        ) {
          if (!currentPeriodEnd) return promoMembershipUntil;
          if (!promoMembershipUntil) return currentPeriodEnd;
          return new Date(currentPeriodEnd).getTime() >=
                 new Date(promoMembershipUntil).getTime()
            ? currentPeriodEnd
            : promoMembershipUntil;
        }
        if (effectiveStatus === 'promo_active') {
          return promoMembershipUntil;
        }
        return null;
      })();

      return {
        isPremium: plan !== 'free',
        plan,
        status,
        currentPeriodEnd,
        billingCycle,
        razorpaySubscriptionId,
        accessType,
        hasAccess: access.has_access,
        accessReason: access.reason,
        effectiveStatus,
        effectivePeriodEnd,
      };
    } catch (error) {
      console.error('Error fetching subscription status:', error);
      return EMPTY_STATUS;
    }
  },

  async startCheckout(
    plan: 'discipline' | 'premium',
    billingCycle: 'monthly' | 'quarterly',
  ): Promise<CheckoutResult> {
    try {
      const planType = planTypeForPurchase(plan, billingCycle);
      const { data, error } = await supabase.functions.invoke(
        'create-razorpay-subscription',
        { body: { plan_type: planType } },
      );
      if (error) {
        const { status, message } = await extractFunctionError(error);
        if (isRecurringPaymentFallback(status, message)) {
          const amount = oneTimeAmountForPurchase(plan, billingCycle);
          const fallback = await supabase.functions.invoke('create-razorpay-order', {
            body: { amount, fallback: true },
          });
          if (!fallback.error && fallback.data?.order_id) {
            return {
              subscriptionId: null,
              keyId: typeof fallback.data.razorpay_key_id === 'string' ? fallback.data.razorpay_key_id : null,
              shortUrl: null,
              fallbackOrderId: fallback.data.order_id,
              fallbackAmount: typeof fallback.data.amount === 'number' ? fallback.data.amount : amount,
              error: null,
              status: 200,
            };
          }
        }
        return { subscriptionId: null, keyId: null, shortUrl: null, fallbackOrderId: null, fallbackAmount: null, error: message, status };
      }
      if (!data || typeof data.subscription_id !== 'string') {
        return {
          subscriptionId: null,
          keyId: null,
          shortUrl: null,
          fallbackOrderId: null,
          fallbackAmount: null,
          error: 'No subscription returned',
          status: 0,
        };
      }
      return {
        subscriptionId: data.subscription_id,
        keyId: typeof data.razorpay_key_id === 'string' ? data.razorpay_key_id : null,
        shortUrl: typeof data.short_url === 'string' ? data.short_url : null,
        fallbackOrderId: null,
        fallbackAmount: null,
        error: null,
        status: 200,
      };
    } catch (err) {
      const { status, message } = await extractFunctionError(err);
      return { subscriptionId: null, keyId: null, shortUrl: null, fallbackOrderId: null, fallbackAmount: null, error: message, status };
    }
  },

  async startOneTimeCheckout(
    plan: 'discipline' | 'premium',
    billingCycle: 'monthly' | 'quarterly' = 'monthly',
  ): Promise<OneTimeCheckoutResult> {
    try {
      const amount = oneTimeAmountForPurchase(plan, billingCycle);
      const { data, error } = await supabase.functions.invoke(
        'create-razorpay-order',
        { body: { amount } },
      );
      if (error) {
        const { status, message } = await extractFunctionError(error);
        return { orderId: null, amount: null, keyId: null, error: message, status };
      }
      if (!data || typeof data.order_id !== 'string') {
        return { orderId: null, amount: null, keyId: null, error: 'No order returned', status: 0 };
      }
      return {
        orderId: data.order_id,
        amount: typeof data.amount === 'number' ? data.amount : null,
        keyId: typeof data.razorpay_key_id === 'string' ? data.razorpay_key_id : null,
        error: null,
        status: 200,
      };
    } catch (err) {
      const { status, message } = await extractFunctionError(err);
      return { orderId: null, amount: null, keyId: null, error: message, status };
    }
  },

  async verifyPayment(input: {
    type: 'subscription' | 'order';
    paymentId: string;
    subscriptionId?: string;
    orderId?: string;
    signature: string;
  }): Promise<{ ok: boolean; error: string | null }> {
    const { data, error } = await supabase.functions.invoke('verify-razorpay-payment', {
      body: {
        type: input.type,
        payment_id: input.paymentId,
        subscription_id: input.subscriptionId,
        order_id: input.orderId,
        signature: input.signature,
      },
    });
    if (error) return { ok: false, error: error.message ?? 'Payment verification failed' };
    return { ok: data?.ok === true, error: data?.ok === true ? null : 'Payment verification failed' };
  },

  async cancelAutoRenewal(): Promise<CancelResult> {
    try {
      const { data, error } = await supabase.functions.invoke(
        'cancel-razorpay-subscription',
        { body: {} },
      );
      if (error) {
        const { message } = await extractFunctionError(error);
        return { ok: false, alreadyCancelled: false, currentPeriodEnd: null, error: message };
      }
      return {
        ok: true,
        alreadyCancelled: data?.already_cancelled === true,
        currentPeriodEnd:
          typeof data?.current_period_end === 'string'
            ? data.current_period_end
            : null,
        error: null,
      };
    } catch (err) {
      const { message } = await extractFunctionError(err);
      return { ok: false, alreadyCancelled: false, currentPeriodEnd: null, error: message };
    }
  },
};