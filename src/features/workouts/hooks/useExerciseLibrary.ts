import { useQuery } from '@tanstack/react-query';
import { workoutService } from '../services/workoutService';

export function useExerciseLibrary() {
  return useQuery({
    queryKey: ['workouts', 'exercises'],
    queryFn: () => workoutService.getExerciseLibrary(),
    staleTime: Infinity,
    gcTime: 24 * 60 * 60 * 1000,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
