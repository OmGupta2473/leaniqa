import { useQuery } from '@tanstack/react-query';
import { subscriptionService } from '../services/subscriptionService';
import { ENTITLEMENTS, type Entitlements, type PlanId } from '../entitlements';

export interface UseEntitlementsResult {
  plan: PlanId;
  entitlements: Entitlements;
  /** Effective access from resolve_user_access, not the raw subscription row. */
  hasAccess: boolean;
  /** Reason string from resolve_user_access ('sub_active', 'promo_active', …). */
  accessReason: string;
  /** True only during the initial fetch — used to render skeletons, not error UIs. */
  isLoading: boolean;
  /**
   * True on transport failure OR when subscriptionService.getSubscriptionStatus
   * could not determine status (returns EMPTY_STATUS with status='error').
   * Consumers MUST render an error UI instead of treating this as free.
   */
  isError: boolean;
}

/**
 * Returns the current user's plan and its entitlements plus effective access
 * signals. Uses the shared ['subscription'] query key so React Query dedupes
 * with ProfilePage, PricingPage, and any other consumer.
 */
export function useEntitlements(enabled = true): UseEntitlementsResult {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['subscription'],
    queryFn: () => subscriptionService.getSubscriptionStatus(),
    enabled,
  });

  const plan: PlanId = data?.plan ?? 'free';

  return {
    plan,
    entitlements: ENTITLEMENTS[plan],
    hasAccess: data?.hasAccess ?? false,
    accessReason: data?.accessReason ?? '',
    isLoading,
    // subscriptionService.getSubscriptionStatus catches its own errors and
    // returns EMPTY_STATUS (status='error'); react-query's isError never
    // fires. Fold that signal in so consumers cannot mistake a network
    // failure for a free user.
    isError: isError || data?.status === 'error',
  };
}
