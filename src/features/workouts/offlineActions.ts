import type {
  AddWorkoutSetPayload,
  EditWorkoutSetPayload,
  DeleteWorkoutSetPayload,
  AddWorkoutExercisePayload,
  RemoveWorkoutExercisePayload,
} from '@/shared/services/offlineSyncService';

export type WorkoutSetOfflineAction =
  | { type: 'ADD_WORKOUT_SET'; payload: AddWorkoutSetPayload }
  | { type: 'EDIT_WORKOUT_SET'; payload: EditWorkoutSetPayload }
  | { type: 'DELETE_WORKOUT_SET'; payload: DeleteWorkoutSetPayload };

export interface ReplayedWorkoutSet {
  workoutDate: string;
  exerciseId: string;
  clientToken: string;
  weightKg: number;
  reps: number;
  deleted: boolean;
}

export type WorkoutExerciseOfflineAction =
  | { type: 'ADD_WORKOUT_EXERCISE'; payload: AddWorkoutExercisePayload }
  | { type: 'REMOVE_WORKOUT_EXERCISE'; payload: RemoveWorkoutExercisePayload };

export function replayWorkoutExerciseActions(
  actions: WorkoutExerciseOfflineAction[],
): ReplayedWorkoutExercise[] {
  const byExercise = new Map<string, ReplayedWorkoutExercise>();
  for (const action of actions) {
    const key = `${action.payload.workout_date}:${action.payload.exercise_id}`;
    if (action.type === 'ADD_WORKOUT_EXERCISE') {
      byExercise.set(key, {
        workoutDate: action.payload.workout_date,
        exerciseId: action.payload.exercise_id,
        removed: false,
      });
    } else {
      byExercise.set(key, {
        workoutDate: action.payload.workout_date,
        exerciseId: action.payload.exercise_id,
        removed: true,
      });
    }
  }
  return Array.from(byExercise.values());
}

export interface ReplayedWorkoutExercise {
  workoutDate: string;
  exerciseId: string;
  removed: boolean;
}

export function replayWorkoutSetActions(
  actions: WorkoutSetOfflineAction[],
): ReplayedWorkoutSet[] {
  const byToken = new Map<string, ReplayedWorkoutSet>();

  for (const action of actions) {
    if (action.type === 'DELETE_WORKOUT_SET') {
      const payload = action.payload;
      const existing = byToken.get(payload.client_token);
      if (existing) {
        existing.deleted = true;
      } else {
        byToken.set(payload.client_token, {
          workoutDate: payload.workout_date,
          exerciseId: payload.exercise_id,
          clientToken: payload.client_token,
          weightKg: 0,
          reps: 1,
          deleted: true,
        });
      }
      continue;
    }

    const payload = action.payload;
    const existing = byToken.get(payload.client_token);

    // Duplicate ADD on an existing non-deleted set is idempotent.
    if (action.type === 'ADD_WORKOUT_SET' && existing && !existing.deleted) {
      continue;
    }

    // Bug 2: an EDIT queued after a DELETE on the same token is stale — the
    // user's intent is "this set is gone". Keep the token deleted so the
    // flush calls deleteSet, not editSet (which would resurrect the row).
    if (action.type === 'EDIT_WORKOUT_SET' && existing?.deleted) {
      continue;
    }

    byToken.set(payload.client_token, {
      workoutDate: payload.workout_date,
      exerciseId: payload.exercise_id,
      clientToken: payload.client_token,
      weightKg: payload.weight_kg,
      reps: payload.reps,
      deleted: false,
    });
  }

  return Array.from(byToken.values());
}