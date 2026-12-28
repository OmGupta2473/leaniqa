import { useQuery } from '@tanstack/react-query';
import { workoutService } from '../services/workoutService';
import { WORKOUT_LIBRARY_CACHE_VERSION } from '../constants/taxonomy';

export function useExerciseLibrary() {
  return useQuery({
    queryKey: ['workouts', 'exercises', WORKOUT_LIBRARY_CACHE_VERSION],
    queryFn: () => workoutService.getExerciseLibrary(),
    staleTime: Infinity,
    gcTime: 24 * 60 * 60 * 1000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
