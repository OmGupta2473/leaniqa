import { useQuery } from '@tanstack/react-query';
import { workoutService } from '../services/workoutService';

/**
 * Bug 10: owner view.
 * - Query key is `ownerWorkouts` so the member-side flush invalidation of
 *   `['workouts', …]` cannot touch it.
 * - staleTime 5 min, gcTime 10 min, no auto-refetch on mount/focus/reconnect.
 *   Every RPC call writes an audit row; the owner triggers one only by
 *   navigating or pressing Refresh.
 * - The persister's `shouldDehydrateQuery` whitelist excludes this key, so
 *   it is never written to localStorage (third-party data must not outlive
 *   consent). `authService.clearCaches()` drops it on sign-out.
 */
export function useMemberWorkouts(
  gymId: string,
  memberId: string,
  fromDate: string,
  toDate: string,
) {
  return useQuery({
    queryKey: ['ownerWorkouts', 'member', gymId, memberId, fromDate, toDate],
    queryFn: () =>
      workoutService.getMemberWorkouts(gymId, memberId, fromDate, toDate),
    enabled: !!gymId && !!memberId && !!fromDate && !!toDate,
    staleTime: 300_000,
    gcTime: 600_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}