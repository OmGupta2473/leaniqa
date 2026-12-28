// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, act } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkoutSession } from '../types';

const m = vi.hoisted(() => ({
  addSet: vi.fn(),
  editSet: vi.fn(),
  deleteSet: vi.fn(),
  addExercise: vi.fn(),
  removeExercise: vi.fn(),
  enqueue: vi.fn(),
  online: true,
}));

vi.mock('../services/workoutService', () => ({
  workoutService: {
    addSet: m.addSet,
    editSet: m.editSet,
    deleteSet: m.deleteSet,
    addExercise: m.addExercise,
    removeExercise: m.removeExercise,
  },
}));

vi.mock('@/shared/services/offlineSyncService', () => ({
  offlineSyncService: { enqueue: m.enqueue },
}));

vi.mock('@/shared/hooks/useNetworkConnectivity', () => ({
  useNetworkConnectivity: () => m.online,
}));

import { useWorkoutMutations } from './useWorkoutMutations';

const session: WorkoutSession = {
  id: 'session-1',
  user_id: 'user-1',
  workout_date: '2026-12-28',
  notes: null,
  created_at: '',
  updated_at: '',
  exercises: [{
    id: 'workout-exercise-1',
    session_id: 'session-1',
    user_id: 'user-1',
    exercise_id: 'exercise-1',
    position: 1,
    created_at: '',
    exercise: {
      id: 'exercise-1',
      slug: 'flat-barbell-bench-press',
      name: 'Flat Barbell Bench Press',
      muscle: 'mid_chest',
      muscle_group: 'chest',
      secondary_muscles: ['upper_chest', 'triceps'],
      equipment: 'barbell',
      is_unilateral: false,
      aliases: [],
      created_by: null,
      created_at: '',
    },
    sets: [],
  }],
};

beforeEach(() => {
  m.online = true;
  m.addSet.mockReset();
  m.editSet.mockReset();
  m.deleteSet.mockReset();
  m.addExercise.mockReset();
  m.removeExercise.mockReset();
  m.enqueue.mockReset();
});

function createWrapper(client: QueryClient) {
  return function Wrapper({ children }: PropsWithChildren) {
    return (
      <QueryClientProvider client={client}>
        {children}
      </QueryClientProvider>
    );
  };
}

describe('useWorkoutMutations', () => {
  it('optimistically adds a set and invalidates the week cache', async () => {
    m.addSet.mockResolvedValue('set-1');
    const client = new QueryClient();
    client.setQueryData(['workouts', 'week', '2026-12-28'], [session]);
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const { result } = renderHook(
      () => useWorkoutMutations('2026-12-28'),
      { wrapper: createWrapper(client) },
    );

    await act(async () => {
      await result.current.addSet({
        workoutDate: '2026-12-28',
        exerciseId: 'exercise-1',
        weightKg: 40,
        reps: 8,
      });
    });

    expect(invalidate).toHaveBeenCalled();
  });

  it('rolls back an optimistic set when the write fails', async () => {
    m.addSet.mockRejectedValue(new Error('Set limit reached'));
    const client = new QueryClient();
    client.setQueryData(['workouts', 'week', '2026-12-28'], [session]);
    const { result } = renderHook(
      () => useWorkoutMutations('2026-12-28'),
      { wrapper: createWrapper(client) },
    );

    await expect(act(async () => {
      await result.current.addSet({
        workoutDate: '2026-12-28',
        exerciseId: 'exercise-1',
        weightKg: 40,
        reps: 8,
      });
    })).rejects.toThrow('Set limit reached');

    expect(
      (client.getQueryData(['workouts', 'week', '2026-12-28']) as WorkoutSession[])
        [0].exercises[0].sets,
    ).toEqual([]);
  });

  it('queues set writes offline and does not call the server', async () => {
    m.online = false;
    const client = new QueryClient();
    client.setQueryData(['workouts', 'week', '2026-12-28'], [session]);
    const { result } = renderHook(
      () => useWorkoutMutations('2026-12-28'),
      { wrapper: createWrapper(client) },
    );

    await act(async () => {
      await result.current.addSet({
        workoutDate: '2026-12-28',
        exerciseId: 'exercise-1',
        weightKg: 42.5,
        reps: 10,
      });
    });

    expect(m.addSet).not.toHaveBeenCalled();
    expect(m.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'ADD_WORKOUT_SET',
        payload: expect.objectContaining({
          workout_date: '2026-12-28',
          exercise_id: 'exercise-1',
          weight_kg: 42.5,
          reps: 10,
          client_token: expect.any(String),
        }),
      }),
    );
  });
    it('resolves the mutation without awaiting the week refetch (stuck-saving fix)', async () => {
    let resolveRefetch!: () => void;
    const refetchSpy = vi.fn(
      () => new Promise<void>((resolve) => { resolveRefetch = resolve; }),
    );
    m.addSet.mockResolvedValue('set-1');
    const client = new QueryClient();
    client.setQueryData(['workouts', 'week', '2026-12-28'], [session]);
    // Override invalidateQueries with a promise that never resolves in this test.
    const invalidate = vi.spyOn(client, 'invalidateQueries').mockImplementation(refetchSpy as never);

    const { result } = renderHook(
      () => useWorkoutMutations('2026-12-28'),
      { wrapper: createWrapper(client) },
    );

    await act(async () => {
      await result.current.addSet({
        workoutDate: '2026-12-28',
        exerciseId: 'exercise-1',
        weightKg: 40,
        reps: 8,
      });
    });

    // The mutation resolved even though the refetch promise is still pending.
    expect(m.addSet).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalled();
    resolveRefetch(); // cleanup
  });
});
