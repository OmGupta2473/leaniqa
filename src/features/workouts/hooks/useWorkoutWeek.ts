import { useQuery } from '@tanstack/react-query';
import { getWorkoutWeekDays } from '../utils/weekDates';
import { workoutService } from '../services/workoutService';

export function useWorkoutWeek(weekStart: string) {
  const days = getWorkoutWeekDays(weekStart);
  return useQuery({
    queryKey: ['workouts', 'week', weekStart],
    queryFn: () => workoutService.getWorkoutWeek(days[0], days[6]),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
  });
}
