export type WorkoutMuscle =
  | 'upper_chest'
  | 'mid_chest'
  | 'lower_chest'
  | 'lats'
  | 'mid_back'
  | 'traps'
  | 'lower_back'
  | 'front_delts'
  | 'side_delts'
  | 'rear_delts'
  | 'biceps'
  | 'triceps'
  | 'forearms'
  | 'upper_abs'
  | 'lower_abs'
  | 'obliques'
  | 'core'
  | 'quads'
  | 'hamstrings'
  | 'adductors'
  | 'abductors'
  | 'glutes'
  | 'calves';

export type WorkoutMuscleGroup =
  | 'chest'
  | 'back'
  | 'shoulders'
  | 'arms'
  | 'abs'
  | 'legs'
  | 'glutes'
  | 'calves';

export type WorkoutEquipment =
  | 'barbell'
  | 'dumbbell'
  | 'cable'
  | 'machine'
  | 'smith'
  | 'bodyweight'
  | 'other';

export interface WorkoutExerciseDefinition {
  id: string;
  slug: string;
  name: string;
  muscle: WorkoutMuscle;
  muscle_group: WorkoutMuscleGroup;
  secondary_muscles: WorkoutMuscle[];
  equipment: WorkoutEquipment;
  is_unilateral: boolean;
  aliases: string[];
  created_by: string | null;
  created_at: string;
}

export interface WorkoutSet {
  id: string;
  workout_exercise_id: string;
  user_id: string;
  set_number: number;
  weight_kg: number;
  reps: number;
  client_token: string | null;
  created_at: string;
  updated_at: string;
}

export interface WorkoutExercise {
  id: string;
  session_id: string;
  user_id: string;
  exercise_id: string;
  position: number;
  created_at: string;
  exercise: WorkoutExerciseDefinition;
  sets: WorkoutSet[];
}

export interface WorkoutSession {
  id: string;
  user_id: string;
  workout_date: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
  exercises: WorkoutExercise[];
}

export interface WorkoutSummary {
  exerciseCount: number;
  setCount: number;
  totalVolumeKg: number;
}
