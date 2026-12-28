import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
}));

vi.mock('@/shared/utils/supabase', () => ({
  supabase: {
    rpc: m.rpc,
    from: m.from,
  },
}));

vi.mock('@/features/auth/services/authService', () => ({
  authService: {
    getUserId: vi.fn(async () => 'user-1'),
  },
}));

import { workoutService } from './workoutService';

beforeEach(() => {
  m.rpc.mockReset();
  m.from.mockReset();
});

describe('workoutService exercise library', () => {
  it('fetches the exercise library once through the service', async () => {
    const order = vi.fn(async () => ({
      data: [{
        id: 'exercise-1',
        slug: 'flat-barbell-bench-press',
        name: 'Flat Barbell Bench Press',
        muscle: 'mid_chest',
        muscle_group: 'chest',
        secondary_muscles: ['triceps'],
        equipment: 'barbell',
        is_unilateral: false,
        aliases: ['Bench Press'],
        created_by: null,
        created_at: '2026-12-28T00:00:00Z',
      }],
      error: null,
    }));
    m.from.mockReturnValue({
      select: vi.fn(() => ({
        order,
      })),
    });

    const exercises = await workoutService.getExerciseLibrary();
    expect(m.from).toHaveBeenCalledWith('exercises');
    expect(exercises).toHaveLength(1);
    expect(exercises[0].slug).toBe('flat-barbell-bench-press');
  });
});

describe('workoutService last-time lookup', () => {
  it('returns every set of the most recent prior session, sorted', async () => {
    const limit = vi.fn(async () => ({
      data: [{
        workout_date: '2026-12-21',
        workout_exercises: [{
          exercise_id: 'exercise-1',
          workout_sets: [
            { set_number: 3, weight_kg: '42.50', reps: 6, created_at: '2026-12-21T10:20:00Z' },
            { set_number: 1, weight_kg: '40.00', reps: 8, created_at: '2026-12-21T10:00:00Z' },
            { set_number: 2, weight_kg: '41.00', reps: 7, created_at: '2026-12-21T10:10:00Z' },
          ],
        }],
      }],
      error: null,
    }));
    const order = vi.fn(() => ({ limit }));
    const lt = vi.fn(() => ({ order }));
    const eq = vi.fn(() => ({ lt }));
    m.from.mockReturnValue({ select: vi.fn(() => ({ eq })) });

    const result = await workoutService.getLastWorkoutTimes(
      ['exercise-1', 'exercise-2'],
      '2026-12-28',
    );

    expect(result['exercise-1']).toEqual({
      exerciseId: 'exercise-1',
      workoutDate: '2026-12-21',
      sets: [
        { setNumber: 1, weightKg: 40, reps: 8 },
        { setNumber: 2, weightKg: 41, reps: 7 },
        { setNumber: 3, weightKg: 42.5, reps: 6 },
      ],
    });
    expect(result['exercise-2']).toBeNull();
  });
});
describe('workoutService gym owner workouts', () => {
  it('groups flat RPC rows into sessions, exercises and sets', async () => {
    m.rpc.mockResolvedValue({
      data: [{
        session_id: 'session-1',
        workout_date: '2026-12-28',
        workout_exercise_id: 'exercise-row-1',
        exercise_id: 'exercise-1',
        exercise_slug: 'flat-barbell-bench-press',
        exercise_name: 'Flat Barbell Bench Press',
        muscle: 'mid_chest',
        muscle_group: 'chest',
        secondary_muscles: ['triceps'],
        equipment: 'barbell',
        is_unilateral: false,
        exercise_position: 1,
        set_id: 'set-1',
        set_number: 1,
        weight_kg: '40.00',
        reps: 8,
        set_created_at: '2026-12-28T10:00:00Z',
      }],
      error: null,
    });

    const result = await workoutService.getMemberWorkouts(
      'gym-1',
      'member-1',
      '2026-12-22',
      '2026-12-28',
    );

    expect(m.rpc).toHaveBeenCalledWith('get_member_workouts', {
      p_gym_id: 'gym-1',
      p_member_id: 'member-1',
      p_from: '2026-12-22',
      p_to: '2026-12-28',
    });
    expect(result.ok).toBe(true);
    expect(result.data?.[0].exercises[0].sets[0]).toMatchObject({
      setNumber: 1,
      weightKg: 40,
      reps: 8,
    });
  });

  it('maps a gym_paused error to gym_paused', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'gym_paused' },
    });
    const result = await workoutService.getMemberWorkouts(
      'gym-1', 'member-1', '2026-12-22', '2026-12-28',
    );
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('gym_paused');
  });

  it('maps a member_not_sharing error to member_not_sharing', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { code: 'P0001', message: 'member_not_sharing' },
    });
    const result = await workoutService.getMemberWorkouts(
      'gym-1', 'member-1', '2026-12-22', '2026-12-28',
    );
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('member_not_sharing');
  });

  it('narrows 0A000: non-volatile → gym_paused, generic → network', async () => {
    m.rpc.mockResolvedValue({
      data: null,
      error: { code: '0A000', message: 'UPDATE is not allowed in a non-volatile function' },
    });
    const paused = await workoutService.getMemberWorkouts(
      'gym-1', 'member-1', '2026-12-22', '2026-12-28',
    );
    expect(paused.errorCode).toBe('gym_paused');

    m.rpc.mockResolvedValue({
      data: null,
      error: { code: '0A000', message: 'feature not supported' },
    });
    const generic = await workoutService.getMemberWorkouts(
      'gym-1', 'member-1', '2026-12-22', '2026-12-28',
    );
    expect(generic.errorCode).toBe('network');
  });

  it('sorts exercises by position and sets by set_number', async () => {
    m.rpc.mockResolvedValue({
      data: [
        {
          session_id: 's-1', workout_date: '2026-12-28',
          workout_exercise_id: 'we-b', exercise_id: 'ex-b', exercise_slug: 'b',
          exercise_name: 'B', muscle: 'mid_chest', muscle_group: 'chest',
          secondary_muscles: [], equipment: 'barbell', is_unilateral: false,
          exercise_position: 2, set_id: 'set-b2', set_number: 2, weight_kg: '50', reps: 5,
          set_created_at: '2026-12-28T10:20:00Z',
        },
        {
          session_id: 's-1', workout_date: '2026-12-28',
          workout_exercise_id: 'we-a', exercise_id: 'ex-a', exercise_slug: 'a',
          exercise_name: 'A', muscle: 'mid_chest', muscle_group: 'chest',
          secondary_muscles: [], equipment: 'barbell', is_unilateral: false,
          exercise_position: 1, set_id: 'set-a2', set_number: 2, weight_kg: '40', reps: 8,
          set_created_at: '2026-12-28T10:10:00Z',
        },
        {
          session_id: 's-1', workout_date: '2026-12-28',
          workout_exercise_id: 'we-a', exercise_id: 'ex-a', exercise_slug: 'a',
          exercise_name: 'A', muscle: 'mid_chest', muscle_group: 'chest',
          secondary_muscles: [], equipment: 'barbell', is_unilateral: false,
          exercise_position: 1, set_id: 'set-a1', set_number: 1, weight_kg: '40', reps: 8,
          set_created_at: '2026-12-28T10:00:00Z',
        },
      ],
      error: null,
    });

    const result = await workoutService.getMemberWorkouts(
      'gym-1', 'member-1', '2026-12-22', '2026-12-28',
    );

    expect(result.ok).toBe(true);
    expect(result.data?.[0].exercises.map((e) => e.exerciseId)).toEqual(['ex-a', 'ex-b']);
    expect(result.data?.[0].exercises[0].sets.map((s) => s.setNumber)).toEqual([1, 2]);
  });
});
