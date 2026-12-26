import type { PlanId } from '../entitlements';

/**
 * The plan a user should see as "current" for PURCHASE purposes. For promo
 * users (accessReason='promo_active') the effective plan is premium, but the
 * paid plans must remain buyable — otherwise they can never convert to a real
 * subscription. Override to 'free' so both Discipline and Premium cards show
 * their buy CTA.
 *
 * Never overrides for real paid reasons (sub_active, cancelled_but_active,
 * one_time_active, beta_active) — those genuinely hold a current plan.
 */
export function derivePurchasePlan(
  effectivePlan: PlanId,
  accessReason: string,
): PlanId {
  if (accessReason === 'promo_active') return 'free';
  return effectivePlan;
}

/**
 * True only when the user's sole access source is a gym promo. Drives the
 * "Subscribed via gym promo" banner and the suppression of the
 * "You're on the premium plan" footer.
 */
export function isPromoOnly(accessReason: string): boolean {
  return accessReason === 'promo_active';
}

export type LeaniqaPlanType =
  | 'discipline_monthly'
  | 'premium_monthly'
  | 'quarterly_399'
  | 'premium_quarterly_799';

export function planTypeForPurchase(
  plan: 'discipline' | 'premium',
  billingCycle: 'monthly' | 'quarterly',
): LeaniqaPlanType {
  if (plan === 'discipline') {
    return billingCycle === 'monthly' ? 'discipline_monthly' : 'quarterly_399';
  }
  return billingCycle === 'monthly' ? 'premium_monthly' : 'premium_quarterly_799';
}

export function oneTimeAmountForPurchase(
  plan: 'discipline' | 'premium',
  billingCycle: 'monthly' | 'quarterly',
): number {
  if (plan === 'discipline') return billingCycle === 'monthly' ? 14900 : 39900;
  return billingCycle === 'monthly' ? 29900 : 79900;
}

export function isRecurringPaymentFallback(status: number, error: string | null): boolean {
  const message = (error ?? '').toLowerCase();
  return status === 401 ||
    message.includes('recurring_payment_not_enabled') ||
    message.includes('recurring payments are not enabled');
}