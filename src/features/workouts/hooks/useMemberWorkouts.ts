import { useQuery } from '@tanstack/react-query';
import { workoutService } from '../services/workoutService';

/**
 * Owner mirror query for one visible week. One RPC call per visible week; the
 * server caps the window at 31 days. Cache key includes both dates so
 * revisiting an already-fetched week hits cache and never fires the RPC again.
 *
 * Every RPC call writes an audit row → no auto-refetch on mount/focus/reconnect.
 * Manual Refresh calls refetch() explicitly.
 */
export function useMemberWorkouts(
  gymId: string,
  memberId: string,
  fromDate: string,
  toDate: string,
  options?: { enabled?: boolean },
) {
  const gate = options?.enabled ?? true;
  return useQuery({
    queryKey: ['ownerWorkouts', 'member', gymId, memberId, fromDate, toDate],
    queryFn: () =>
      workoutService.getMemberWorkouts(gymId, memberId, fromDate, toDate),
    enabled: !!gymId && !!memberId && !!fromDate && !!toDate && gate,
    staleTime: 300_000,
    gcTime: 600_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}