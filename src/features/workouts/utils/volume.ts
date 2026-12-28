import type { WorkoutSession, WorkoutSummary } from '../types';

export function calculateSetVolume(weightKg: number, reps: number): number {
  if (!Number.isFinite(weightKg) || !Number.isFinite(reps)) return 0;
  return Math.round(weightKg * reps * 100) / 100;
}

export function calculateWorkoutSummary(
  sessions: WorkoutSession[],
): WorkoutSummary {
  let exerciseCount = 0;
  let setCount = 0;
  let totalVolumeKg = 0;

  for (const session of sessions) {
    exerciseCount += session.exercises.length;
    for (const exercise of session.exercises) {
      setCount += exercise.sets.length;
      for (const set of exercise.sets) {
        totalVolumeKg += calculateSetVolume(set.weight_kg, set.reps);
      }
    }
  }

  return {
    exerciseCount,
    setCount,
    totalVolumeKg: Math.round(totalVolumeKg * 100) / 100,
  };
}
