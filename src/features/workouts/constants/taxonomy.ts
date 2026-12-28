import type {
  WorkoutEquipment,
  WorkoutMuscle,
  WorkoutMuscleGroup,
} from '../types';

export const WORKOUT_LIBRARY_CACHE_VERSION = '2026-12-28-v1';

export const WORKOUT_MUSCLES: readonly WorkoutMuscle[] = [
  'upper_chest',
  'mid_chest',
  'lower_chest',
  'lats',
  'mid_back',
  'traps',
  'lower_back',
  'front_delts',
  'side_delts',
  'rear_delts',
  'biceps',
  'triceps',
  'forearms',
  'upper_abs',
  'lower_abs',
  'obliques',
  'core',
  'quads',
  'hamstrings',
  'adductors',
  'abductors',
  'glutes',
  'calves',
] as const;

export const WORKOUT_MUSCLE_GROUPS: readonly WorkoutMuscleGroup[] = [
  'chest',
  'back',
  'shoulders',
  'arms',
  'abs',
  'legs',
  'glutes',
  'calves',
] as const;

export const WORKOUT_EQUIPMENT: readonly WorkoutEquipment[] = [
  'barbell',
  'dumbbell',
  'cable',
  'machine',
  'smith',
  'bodyweight',
  'other',
] as const;
