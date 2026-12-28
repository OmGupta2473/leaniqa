import type { WorkoutMuscle } from '../types';

export type MuscleView = 'front' | 'back';

export const MUSCLE_VIEW: Readonly<Record<WorkoutMuscle, MuscleView>> = {
  upper_chest: 'front',
  mid_chest: 'front',
  lower_chest: 'front',
  lats: 'back',
  mid_back: 'back',
  traps: 'back',
  lower_back: 'back',
  front_delts: 'front',
  side_delts: 'front',
  rear_delts: 'back',
  biceps: 'front',
  triceps: 'back',
  forearms: 'front',
  upper_abs: 'front',
  lower_abs: 'front',
  obliques: 'front',
  core: 'front',
  quads: 'front',
  hamstrings: 'back',
  adductors: 'front',
  abductors: 'front',
  glutes: 'back',
  calves: 'back',
};

export function getMuscleView(muscle: WorkoutMuscle): MuscleView {
  return MUSCLE_VIEW[muscle];
}
