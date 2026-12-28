import { describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  useQuery: vi.fn((options: unknown) => options),
}));

vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/react-query')>();
  return { ...actual, useQuery: m.useQuery };
});

import { useExerciseLibrary } from './useExerciseLibrary';
import { useWorkoutWeek } from './useWorkoutWeek';
import { selectWorkoutDay } from './useWorkoutDay';
import { WORKOUT_LIBRARY_CACHE_VERSION } from '../constants/taxonomy';
import { useMemberWorkouts } from './useMemberWorkouts';
import { useLastWorkoutTimes } from './useLastWorkoutTimes';

describe('workout hooks', () => {
  it('uses an immutable exercise-library query', () => {
    const options = useExerciseLibrary() as unknown as Record<string, unknown>;
    expect(options.queryKey).toEqual([
      'workouts',
      'exercises',
      WORKOUT_LIBRARY_CACHE_VERSION,
    ]);
    expect(options.staleTime).toBe(Infinity);
  });

  it('uses one Monday-Sunday week query', () => {
    const options = useWorkoutWeek('2026-12-28') as unknown as Record<string, unknown>;
    expect(options.queryKey).toEqual(['workouts', 'week', '2026-12-28']);
  });

  it('derives a day session from the week query', () => {
    const day = selectWorkoutDay([{
      id: 'session-1',
      user_id: 'user-1',
      workout_date: '2026-12-28',
      notes: null,
      created_at: '',
      updated_at: '',
      exercises: [],
    }], '2026-12-28');
    expect(day?.workout_date).toBe('2026-12-28');
  });

  it('fetches owner member workouts once per visible week', () => {
    const options = useMemberWorkouts(
      'gym-1',
      'member-1',
      '2026-12-22',
      '2026-12-28',
    ) as unknown as Record<string, unknown>;
    expect(options.queryKey).toEqual([
      'ownerWorkouts',
      'member',
      'gym-1',
      'member-1',
      '2026-12-22',
      '2026-12-28',
    ]);
    expect(options.staleTime).toBe(300_000);
    expect(options.refetchOnWindowFocus).toBe(false);
    expect(options.refetchOnMount).toBe(false);
    expect(options.refetchOnReconnect).toBe(false);
  });

  it('batches last-time lookups under one stable query', () => {
    const options = useLastWorkoutTimes(
      ['exercise-2', 'exercise-1', 'exercise-1'],
      '2026-12-28',
    ) as unknown as Record<string, unknown>;
    expect(options.queryKey).toEqual([
      'workouts',
      'last-times',
      ['exercise-1', 'exercise-2'],
      '2026-12-28',
    ]);
    expect(options.refetchOnWindowFocus).toBe(false);
  });
});
