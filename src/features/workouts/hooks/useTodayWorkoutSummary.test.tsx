// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkoutSession } from '../types';

const m = vi.hoisted(() => ({ getWorkoutWeek: vi.fn() }));

vi.mock('../services/workoutService', () => ({
  workoutService: { getWorkoutWeek: m.getWorkoutWeek },
}));

import { useTodayWorkoutSummary } from './useTodayWorkoutSummary';

const emptySession: WorkoutSession[] = [];

const filled: WorkoutSession[] = [{
  id: 'session-1',
  user_id: 'user-1',
  workout_date: '2026-12-28',
  notes: null,
  created_at: '',
  updated_at: '',
  exercises: [
    {
      id: 'we-1', session_id: 'session-1', user_id: 'user-1',
      exercise_id: 'ex-1', position: 1, created_at: '',
      exercise: {
        id: 'ex-1', slug: 'squat', name: 'Squat', muscle: 'quads',
        muscle_group: 'legs', secondary_muscles: [], equipment: 'barbell',
        is_unilateral: false, aliases: [], created_by: null, created_at: '',
      },
      sets: [
        { id: 's1', workout_exercise_id: 'we-1', user_id: 'user-1', set_number: 1, weight_kg: 40, reps: 5, client_token: null, created_at: '', updated_at: '' },
        { id: 's2', workout_exercise_id: 'we-1', user_id: 'user-1', set_number: 2, weight_kg: 50, reps: 5, client_token: null, created_at: '', updated_at: '' },
      ],
    },
    {
      id: 'we-2', session_id: 'session-1', user_id: 'user-1',
      exercise_id: 'ex-2', position: 2, created_at: '',
      exercise: {
        id: 'ex-2', slug: 'bench', name: 'Bench', muscle: 'mid_chest',
        muscle_group: 'chest', secondary_muscles: [], equipment: 'barbell',
        is_unilateral: false, aliases: [], created_by: null, created_at: '',
      },
      sets: [
        { id: 's3', workout_exercise_id: 'we-2', user_id: 'user-1', set_number: 1, weight_kg: 60, reps: 8, client_token: null, created_at: '', updated_at: '' },
      ],
    },
  ],
}];

beforeEach(() => {
  m.getWorkoutWeek.mockReset();
});

function wrapperWithClient() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
}

describe('useTodayWorkoutSummary', () => {
  it('returns empty when no session exists today', async () => {
    m.getWorkoutWeek.mockResolvedValue(emptySession);
    const { result } = renderHook(() => useTodayWorkoutSummary('2026-12-28'), {
      wrapper: wrapperWithClient(),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      hasWorkout: false, exerciseCount: 0, setCount: 0,
    });
    expect(m.getWorkoutWeek).toHaveBeenCalledWith('2026-12-28', '2026-12-28');
  });

  it('counts exercises and sets when a workout is logged', async () => {
    m.getWorkoutWeek.mockResolvedValue(filled);
    const { result } = renderHook(() => useTodayWorkoutSummary('2026-12-28'), {
      wrapper: wrapperWithClient(),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      hasWorkout: true, exerciseCount: 2, setCount: 3,
    });
  });

  it('treats an empty session as no workout', async () => {
    m.getWorkoutWeek.mockResolvedValue([{ ...filled[0], exercises: [] }]);
    const { result } = renderHook(() => useTodayWorkoutSummary('2026-12-28'), {
      wrapper: wrapperWithClient(),
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({
      hasWorkout: false, exerciseCount: 0, setCount: 0,
    });
  });
});