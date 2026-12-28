import { useQuery } from '@tanstack/react-query';
import { workoutService } from '../services/workoutService';

export function useMemberWorkouts(
  gymId: string,
  memberId: string,
  fromDate: string,
  toDate: string,
) {
  return useQuery({
    queryKey: ['workouts', 'member', gymId, memberId, fromDate, toDate],
    queryFn: () =>
      workoutService.getMemberWorkouts(gymId, memberId, fromDate, toDate),
    enabled: !!gymId && !!memberId && !!fromDate && !!toDate,
    staleTime: 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
  });
}
