import { useQuery } from '@tanstack/react-query';
import { workoutService } from '../services/workoutService';

export function useRecentExerciseIds(limit = 8) {
  return useQuery({
    queryKey: ['workouts', 'recent-exercises', limit],
    queryFn: () => workoutService.getRecentExerciseIds(limit),
    staleTime: 60_000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
  });
}
