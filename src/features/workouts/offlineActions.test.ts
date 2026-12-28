import { describe, expect, it } from 'vitest';
import type {
  AddWorkoutSetPayload,
  DeleteWorkoutSetPayload,
  EditWorkoutSetPayload,
  AddWorkoutExercisePayload,
  RemoveWorkoutExercisePayload,
} from '@/shared/services/offlineSyncService';
import { replayWorkoutSetActions, replayWorkoutExerciseActions } from './offlineActions';

describe('workout offline natural keys', () => {
  const add: AddWorkoutSetPayload = {
    workout_date: '2026-12-28',
    exercise_id: 'exercise-1',
    client_token: '11111111-1111-4111-8111-111111111111',
    weight_kg: 40,
    reps: 8,
  };

  it('creates set actions with natural keys and a client token', () => {
    expect(add.workout_date).toBe('2026-12-28');
    expect(add.exercise_id).toBe('exercise-1');
    expect(add.client_token).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });

  it('edits and deletes by client token with natural workout context', () => {
    const edit: EditWorkoutSetPayload = {
      ...add,
      weight_kg: 42.5,
      reps: 10,
    };
    const remove: DeleteWorkoutSetPayload = {
      workout_date: edit.workout_date,
      exercise_id: edit.exercise_id,
      client_token: edit.client_token,
    };
    expect(edit.client_token).toBe(add.client_token);
    expect(remove.client_token).toBe(add.client_token);
  });

  it('does not include server set or exercise ids in natural-key payloads', () => {
    expect(add).not.toHaveProperty('set_id');
    expect(add).not.toHaveProperty('workout_exercise_id');
  });

  it('replays ADD_WORKOUT_EXERCISE and REMOVE_WORKOUT_EXERCISE by natural keys', () => {
    expect(replayWorkoutExerciseActions([
      {
        type: 'ADD_WORKOUT_EXERCISE',
        payload: { workout_date: '2026-12-28', exercise_id: 'exercise-1' },
      },
      {
        type: 'REMOVE_WORKOUT_EXERCISE',
        payload: { workout_date: '2026-12-28', exercise_id: 'exercise-1' },
      },
    ])).toEqual([{
      workoutDate: '2026-12-28',
      exerciseId: 'exercise-1',
      removed: true,
    }]);
  });

  it('replays duplicate ADD idempotently', () => {
    expect(replayWorkoutSetActions([
      { type: 'ADD_WORKOUT_SET', payload: add },
      { type: 'ADD_WORKOUT_SET', payload: { ...add, weight_kg: 100, reps: 1 } },
    ])[0]).toMatchObject({ weightKg: 40, reps: 8, deleted: false });
  });

  it('replays EDIT before ADD in payload order', () => {
    expect(replayWorkoutSetActions([
      { type: 'EDIT_WORKOUT_SET', payload: { ...add, weight_kg: 42.5, reps: 10 } },
      { type: 'ADD_WORKOUT_SET', payload: add },
    ])[0]).toMatchObject({ weightKg: 42.5, reps: 10, deleted: false });
  });

  it('delete-then-add leaves the set present in the final replay', () => {
    expect(replayWorkoutSetActions([
      { type: 'DELETE_WORKOUT_SET', payload: { workout_date: add.workout_date, exercise_id: add.exercise_id, client_token: add.client_token } },
      { type: 'ADD_WORKOUT_SET', payload: add },
    ])[0].deleted).toBe(false);
  });

  it('delete alone leaves the set deleted in the final replay', () => {
    expect(replayWorkoutSetActions([
      {
        type: 'DELETE_WORKOUT_SET',
        payload: { workout_date: add.workout_date, exercise_id: add.exercise_id, client_token: add.client_token },
      },
    ])[0].deleted).toBe(true);
  });
});
