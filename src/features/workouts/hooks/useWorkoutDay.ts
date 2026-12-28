import { useMemo } from 'react';
import type { WorkoutSession } from '../types';
import { useWorkoutWeek } from './useWorkoutWeek';

export function selectWorkoutDay(
  sessions: WorkoutSession[],
  workoutDate: string,
): WorkoutSession | null {
  return sessions.find((session) => session.workout_date === workoutDate) ?? null;
}

export function useWorkoutDay(
  weekStart: string,
  workoutDate: string,
) {
  const week = useWorkoutWeek(weekStart);
  const day = useMemo<WorkoutSession | null>(() => {
    return selectWorkoutDay(week.data ?? [], workoutDate);
  }, [week.data, workoutDate]);

  return { ...week, day };
}
