import { useQuery } from '@tanstack/react-query';
import { workoutService } from '../services/workoutService';

export function useLastWorkoutTimes(
  exerciseIds: string[],
  beforeDate: string,
) {
  const stableIds = Array.from(new Set(exerciseIds)).sort();
  return useQuery({
    queryKey: ['workouts', 'last-times', stableIds, beforeDate],
    queryFn: () => workoutService.getLastWorkoutTimes(stableIds, beforeDate),
    enabled: stableIds.length > 0 && !!beforeDate,
    staleTime: 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
}
