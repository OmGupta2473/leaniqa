import type {
  AddWorkoutSetPayload,
  EditWorkoutSetPayload,
  DeleteWorkoutSetPayload,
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
    if (action.type === 'ADD_WORKOUT_SET' && existing && !existing.deleted) {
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
