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
  it('fetches previous sessions in one batched query', async () => {
    const limit = vi.fn(async () => ({
      data: [{
        workout_date: '2026-12-21',
        workout_exercises: [{
          exercise_id: 'exercise-1',
          workout_sets: [{
            set_number: 1,
            weight_kg: '40.00',
            reps: 8,
            created_at: '2026-12-21T10:00:00Z',
          }],
        }],
      }],
      error: null,
    }));
    const order = vi.fn(() => ({ limit }));
    const lt = vi.fn(() => ({ order }));
    const eq = vi.fn(() => ({ lt }));
    m.from.mockReturnValue({
      select: vi.fn(() => ({ eq })),
    });

    const result = await workoutService.getLastWorkoutTimes(
      ['exercise-1', 'exercise-2'],
      '2026-12-28',
    );
    expect(m.from).toHaveBeenCalledWith('workout_sessions');
    expect(result['exercise-1']).toMatchObject({
      workoutDate: '2026-12-21',
      weightKg: 40,
      reps: 8,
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

  it.each([
    ['0A000', 'gym_paused'],
    ['P0001', 'member_not_sharing'],
  ] as const)('maps %s RPC errors to %s', async (code, errorCode) => {
    m.rpc.mockResolvedValue({
      data: null,
      error: {
        code,
        message: code === '0A000' ? 'gym_paused' : 'member_not_sharing',
      },
    });
    const result = await workoutService.getMemberWorkouts(
      'gym-1',
      'member-1',
      '2026-12-22',
      '2026-12-28',
    );
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe(errorCode);
  });
});
