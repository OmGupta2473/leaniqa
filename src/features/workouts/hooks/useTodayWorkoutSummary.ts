import { useQuery } from '@tanstack/react-query';
import { getKolkataDateString } from '@/shared/utils/timezone';
import { workoutService } from '../services/workoutService';

export interface TodayWorkoutSummary {
  hasWorkout: boolean;
  exerciseCount: number;
  setCount: number;
}

/**
 * Status line for the Gym hub hero card. Reflects today's workout for the
 * signed-in user. Uses a dedicated query key so it never shares cache
 * options with the week query.
 *
 * Standards §6: data that changes while the screen is open → staleTime 0,
 * refetchOnMount 'always'. Logging a set on /workouts and returning to /gym
 * must show the fresh count.
 */
export function useTodayWorkoutSummary(todayOverride?: string) {
  const today = todayOverride ?? getKolkataDateString();
  return useQuery({
    queryKey: ['workouts', 'today-summary', today],
    queryFn: async (): Promise<TodayWorkoutSummary> => {
      const sessions = await workoutService.getWorkoutWeek(today, today);
      const session = sessions.find((s) => s.workout_date === today);
      if (!session || session.exercises.length === 0) {
        return { hasWorkout: false, exerciseCount: 0, setCount: 0 };
      }
      const setCount = session.exercises.reduce(
        (sum, ex) => sum + ex.sets.length,
        0,
      );
      return {
        hasWorkout: true,
        exerciseCount: session.exercises.length,
        setCount,
      };
    },
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: true,
  });
}