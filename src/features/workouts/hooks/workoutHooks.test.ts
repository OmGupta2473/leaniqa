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

describe('workout hooks', () => {
  it('uses an immutable exercise-library query', () => {
    const options = useExerciseLibrary() as unknown as Record<string, unknown>;
    expect(options.queryKey).toEqual(['workouts', 'exercises']);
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
});
