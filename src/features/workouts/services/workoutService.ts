import { supabase } from '@/shared/utils/supabase';
import { authService } from '@/features/auth/services/authService';
import type {
  WorkoutExerciseDefinition,
  WorkoutSession,
  WorkoutSet,
} from '../types';

export type WorkoutOwnerErrorCode =
  | 'not_authenticated'
  | 'not_gym_owner'
  | 'gym_paused'
  | 'invalid_window'
  | 'member_not_sharing'
  | 'network';

export interface WorkoutOwnerResult<T> {
  ok: boolean;
  data?: T;
  errorCode?: WorkoutOwnerErrorCode;
  message?: string;
}

export interface GymWorkoutSetRow {
  setId: string;
  setNumber: number;
  weightKg: number;
  reps: number;
  setCreatedAt: string;
}

export interface GymWorkoutExerciseRow {
  workoutExerciseId: string;
  exerciseId: string;
  slug: string;
  name: string;
  muscle: string;
  muscleGroup: string;
  secondaryMuscles: string[];
  equipment: string;
  isUnilateral: boolean;
  position: number;
  sets: GymWorkoutSetRow[];
}

export interface GymWorkoutSessionRow {
  sessionId: string;
  workoutDate: string;
  exercises: GymWorkoutExerciseRow[];
}

/** Bug 15: carry every set from the most recent prior session for this exercise. */
export interface WorkoutLastTime {
  exerciseId: string;
  workoutDate: string;
  sets: Array<{ setNumber: number; weightKg: number; reps: number }>;
}

interface GymWorkoutFlatRow {
  session_id: string;
  workout_date: string;
  workout_exercise_id: string;
  exercise_id: string;
  exercise_slug: string;
  exercise_name: string;
  muscle: string;
  muscle_group: string;
  secondary_muscles: string[] | null;
  equipment: string;
  is_unilateral: boolean;
  exercise_position: number;
  set_id: string;
  set_number: number;
  weight_kg: number | string;
  reps: number;
  set_created_at: string;
}

function mapOwnerError(error: { message?: string; code?: string }):
  WorkoutOwnerResult<never> {
  const message = (error.message ?? '').toLowerCase();
  // Bug 11: narrow gym_paused to messages that actually say so, plus the
  // specific 0A000 raised by gym_is_active's STABLE+UPDATE pattern.
  if (message.includes('gym_paused')) {
    return { ok: false, errorCode: 'gym_paused', message: 'Gym inactive' };
  }
  if (error.code === '0A000' && message.includes('non-volatile')) {
    return { ok: false, errorCode: 'gym_paused', message: 'Gym inactive' };
  }
  if (message.includes('member_not_sharing')) {
    return { ok: false, errorCode: 'member_not_sharing', message: 'Member has not shared workout data' };
  }
  if (message.includes('invalid_window')) {
    return { ok: false, errorCode: 'invalid_window', message: 'Invalid workout window' };
  }
  if (message.includes('not_gym_owner')) {
    return { ok: false, errorCode: 'not_gym_owner', message: 'Not a gym admin' };
  }
  if (message.includes('not_authenticated')) {
    return { ok: false, errorCode: 'not_authenticated', message: 'Sign in required' };
  }
  return { ok: false, errorCode: 'network', message: error.message ?? 'Could not load workouts' };
}

function classifyWriteError(error: { code?: string; message?: string }): Error {
  const message = (error.message ?? '').toLowerCase();
  if (message.includes('workout_exercise_limit_reached')) {
    return new Error('This workout already has 30 exercises.');
  }
  if (message.includes('workout_set_limit_reached')) {
    return new Error('This exercise already has 30 sets.');
  }
  if (error.code === '23505') {
    return new Error('This item already exists in the workout.');
  }
  if (error.code === '42501' || message.includes('row-level security')) {
    return new Error('This workout is not available to the signed-in account.');
  }
  if (error.code === '0A000' && message.includes('non-volatile')) {
    return new Error('This workout feature is unavailable right now.');
  }
  return new Error(error.message ?? 'Could not update workout.');
}

export const workoutService = {
  async getRecentExerciseIds(limit = 8): Promise<string[]> {
    const userId = await authService.getUserId();
    const { data, error } = await supabase
      .from('workout_sessions')
      .select('workout_date,workout_exercises(exercise_id,position)')
      .eq('user_id', userId)
      .order('workout_date', { ascending: false })
      .limit(30);
    if (error) throw classifyWriteError(error);

    const ids: string[] = [];
    const seen = new Set<string>();
    const sessions = (data ?? []) as unknown as Array<{
      workout_exercises: Array<{ exercise_id: string; position: number }>;
    }>;
    for (const session of sessions) {
      const exercises = (session.workout_exercises ?? [])
        .slice()
        .sort((a, b) => a.position - b.position);
      for (const exercise of exercises) {
        if (seen.has(exercise.exercise_id)) continue;
        seen.add(exercise.exercise_id);
        ids.push(exercise.exercise_id);
        if (ids.length >= limit) return ids;
      }
    }
    return ids;
  },

  async getLastWorkoutTimes(
    exerciseIds: string[],
    beforeDate: string,
  ): Promise<Record<string, WorkoutLastTime | null>> {
    const userId = await authService.getUserId();
    const uniqueIds = Array.from(new Set(exerciseIds));
    const result: Record<string, WorkoutLastTime | null> = {};
    for (const exerciseId of uniqueIds) result[exerciseId] = null;
    if (uniqueIds.length === 0) return result;

    const { data, error } = await supabase
      .from('workout_sessions')
      .select(
        'workout_date,workout_exercises(exercise_id,workout_sets(set_number,weight_kg,reps,created_at))',
      )
      .eq('user_id', userId)
      .lt('workout_date', beforeDate)
      .order('workout_date', { ascending: false })
      .limit(30);
    if (error) throw classifyWriteError(error);

    const sessions = (data ?? []) as unknown as Array<{
      workout_date: string;
      workout_exercises: Array<{
        exercise_id: string;
        workout_sets: Array<{
          set_number: number;
          weight_kg: number | string;
          reps: number;
          created_at: string;
        }>;
      }>;
    }>;

    for (const session of sessions) {
      for (const exercise of session.workout_exercises ?? []) {
        if (
          !uniqueIds.includes(exercise.exercise_id) ||
          result[exercise.exercise_id] !== null
        ) continue;
        const sets = (exercise.workout_sets ?? [])
          .slice()
          .sort((a, b) => a.set_number - b.set_number)
          .map((s) => ({
            setNumber: s.set_number,
            weightKg: Number(s.weight_kg),
            reps: s.reps,
          }));
        if (sets.length === 0) continue;
        result[exercise.exercise_id] = {
          exerciseId: exercise.exercise_id,
          workoutDate: session.workout_date,
          sets,
        };
      }
    }
    return result;
  },

  async getExerciseLibrary(): Promise<WorkoutExerciseDefinition[]> {
    const { data, error } = await supabase
      .from('exercises')
      .select(
        'id,slug,name,muscle,muscle_group,secondary_muscles,equipment,is_unilateral,aliases,created_by,created_at',
      )
      .order('name', { ascending: true });
    if (error) throw classifyWriteError(error);
    return (data ?? []) as unknown as WorkoutExerciseDefinition[];
  },

  async getWorkoutWeek(fromDate: string, toDate: string): Promise<WorkoutSession[]> {
    const userId = await authService.getUserId();
    const { data, error } = await supabase
      .from('workout_sessions')
      .select(
        'id,user_id,workout_date,notes,created_at,updated_at,workout_exercises(id,session_id,user_id,exercise_id,position,created_at,exercises(id,slug,name,muscle,muscle_group,secondary_muscles,equipment,is_unilateral,aliases,created_by,created_at),workout_sets(id,workout_exercise_id,user_id,set_number,weight_kg,reps,client_token,created_at,updated_at))',
      )
      .eq('user_id', userId)
      .gte('workout_date', fromDate)
      .lte('workout_date', toDate)
      .order('workout_date', { ascending: true });

    if (error) throw classifyWriteError(error);

    return ((data ?? []) as unknown as Array<{
      id: string;
      user_id: string;
      workout_date: string;
      notes: string | null;
      created_at: string;
      updated_at: string;
      workout_exercises: Array<{
        id: string;
        session_id: string;
        user_id: string;
        exercise_id: string;
        position: number;
        created_at: string;
        exercises: WorkoutExerciseDefinition;
        workout_sets: Array<WorkoutSet>;
      }>;
    }>).map((session) => ({
      id: session.id,
      user_id: session.user_id,
      workout_date: session.workout_date,
      notes: session.notes,
      created_at: session.created_at,
      updated_at: session.updated_at,
      exercises: (session.workout_exercises ?? [])
        .slice()
        .sort((a, b) => {
          if (a.position !== b.position) return a.position - b.position;
          return a.created_at.localeCompare(b.created_at);
        })
        .map((exercise) => ({
          id: exercise.id,
          session_id: exercise.session_id,
          user_id: exercise.user_id,
          exercise_id: exercise.exercise_id,
          position: exercise.position,
          created_at: exercise.created_at,
          exercise: exercise.exercises,
          sets: (exercise.workout_sets ?? [])
            .slice()
            .sort((a, b) => a.set_number - b.set_number)
            .map((set) => ({ ...set, weight_kg: Number(set.weight_kg) })),
        })),
    }));
  },

  async ensureSession(userId: string, workoutDate: string): Promise<string> {
    const { data, error } = await supabase
      .from('workout_sessions')
      .upsert(
        { user_id: userId, workout_date: workoutDate },
        { onConflict: 'user_id,workout_date', ignoreDuplicates: true },
      )
      .select('id')
      .maybeSingle();
    if (error) throw classifyWriteError(error);
    if (data?.id) return data.id;

    const { data: existing, error: lookupError } = await supabase
      .from('workout_sessions')
      .select('id')
      .eq('user_id', userId)
      .eq('workout_date', workoutDate)
      .maybeSingle();
    if (lookupError) throw classifyWriteError(lookupError);
    if (!existing?.id) throw new Error('Could not create workout session.');
    return existing.id;
  },

  /** Bug 4 + Bug 5: race-safe, real position. */
  async ensureExercise(sessionId: string, exerciseId: string): Promise<string> {
    const userId = await authService.getUserId();

    const { data: existing } = await supabase
      .from('workout_exercises')
      .select('id')
      .eq('session_id', sessionId)
      .eq('exercise_id', exerciseId)
      .maybeSingle();
    if (existing?.id) return existing.id;

    const { data: maxPos } = await supabase
      .from('workout_exercises')
      .select('position')
      .eq('session_id', sessionId)
      .order('position', { ascending: false })
      .limit(1)
      .maybeSingle();
    const position = (maxPos?.position ?? 0) + 1;

    const { data, error } = await supabase
      .from('workout_exercises')
      .upsert(
        { session_id: sessionId, user_id: userId, exercise_id: exerciseId, position },
        { onConflict: 'session_id,exercise_id', ignoreDuplicates: true },
      )
      .select('id')
      .maybeSingle();
    if (error) throw classifyWriteError(error);
    if (data?.id) return data.id;

    const { data: after } = await supabase
      .from('workout_exercises')
      .select('id')
      .eq('session_id', sessionId)
      .eq('exercise_id', exerciseId)
      .maybeSingle();
    if (!after?.id) throw new Error('Could not add exercise.');
    return after.id;
  },

  async addExercise(workoutDate: string, exerciseId: string): Promise<string> {
    const userId = await authService.getUserId();
    const sessionId = await this.ensureSession(userId, workoutDate);

    const { data: existing } = await supabase
      .from('workout_exercises')
      .select('id')
      .eq('session_id', sessionId)
      .eq('exercise_id', exerciseId)
      .maybeSingle();
    if (existing?.id) return existing.id;

    const { data: maxPos } = await supabase
      .from('workout_exercises')
      .select('position')
      .eq('session_id', sessionId)
      .order('position', { ascending: false })
      .limit(1)
      .maybeSingle();
    const position = (maxPos?.position ?? 0) + 1;

    const { data, error } = await supabase
      .from('workout_exercises')
      .upsert(
        { session_id: sessionId, user_id: userId, exercise_id: exerciseId, position },
        { onConflict: 'session_id,exercise_id', ignoreDuplicates: true },
      )
      .select('id')
      .maybeSingle();
    if (error) throw classifyWriteError(error);
    if (data?.id) return data.id;

    const { data: after } = await supabase
      .from('workout_exercises')
      .select('id')
      .eq('session_id', sessionId)
      .eq('exercise_id', exerciseId)
      .maybeSingle();
    if (!after?.id) throw new Error('Could not add exercise.');
    return after.id;
  },

  async removeExercise(workoutDate: string, exerciseId: string): Promise<void> {
    const userId = await authService.getUserId();
    const { data: session } = await supabase
      .from('workout_sessions')
      .select('id')
      .eq('user_id', userId)
      .eq('workout_date', workoutDate)
      .maybeSingle();
    if (!session?.id) return;

    const { error } = await supabase
      .from('workout_exercises')
      .delete()
      .eq('session_id', session.id)
      .eq('exercise_id', exerciseId);
    if (error) throw classifyWriteError(error);
  },

  /** Bug 1: retry once with fresh max+1 on a set_number unique collision. */
  async addSet(input: {
    workoutDate: string;
    exerciseId: string;
    clientToken: string;
    weightKg: number;
    reps: number;
  }): Promise<string> {
    const userId = await authService.getUserId();
    const sessionId = await this.ensureSession(userId, input.workoutDate);
    const workoutExerciseId = await this.ensureExercise(sessionId, input.exerciseId);

    const nextSetNumber = async (): Promise<number> => {
      const { data } = await supabase
        .from('workout_sets')
        .select('set_number')
        .eq('workout_exercise_id', workoutExerciseId)
        .order('set_number', { ascending: false })
        .limit(1)
        .maybeSingle();
      return (data?.set_number ?? 0) + 1;
    };

    const attempt = async (setNumber: number) =>
      supabase
        .from('workout_sets')
        .upsert(
          {
            workout_exercise_id: workoutExerciseId,
            user_id: userId,
            set_number: setNumber,
            weight_kg: input.weightKg,
            reps: input.reps,
            client_token: input.clientToken,
          },
          { onConflict: 'client_token', ignoreDuplicates: true },
        )
        .select('id')
        .maybeSingle();

    let setNumber = await nextSetNumber();
    let { data, error } = await attempt(setNumber);

    if (error?.code === '23505') {
      // Distinguish idempotent hit (client_token) from set_number race.
      const { data: byToken } = await supabase
        .from('workout_sets')
        .select('id')
        .eq('client_token', input.clientToken)
        .maybeSingle();
      if (byToken?.id) return byToken.id;

      setNumber = await nextSetNumber();
      ({ data, error } = await attempt(setNumber));
    }

    if (error) throw classifyWriteError(error);
    if (data?.id) return data.id;

    const { data: existing } = await supabase
      .from('workout_sets')
      .select('id')
      .eq('client_token', input.clientToken)
      .maybeSingle();
    if (!existing?.id) throw new Error('Could not add workout set.');
    return existing.id;
  },

  /**
   * Bug 3: upsert-by-client-token. If the token isn't found but a setId is
   * given (online edit of a legacy row), update by id. If only a token is
   * given (offline flush of a collapsed add), insert via addSet.
   */
  async editSet(input: {
    workoutDate: string;
    exerciseId: string;
    clientToken?: string;
    setId?: string;
    weightKg: number;
    reps: number;
  }): Promise<string> {
    const userId = await authService.getUserId();

    if (input.clientToken) {
      const { data: existing } = await supabase
        .from('workout_sets')
        .select('id')
        .eq('client_token', input.clientToken)
        .maybeSingle();
      if (existing?.id) {
        const { data, error } = await supabase
          .from('workout_sets')
          .update({ weight_kg: input.weightKg, reps: input.reps })
          .eq('id', existing.id)
          .eq('user_id', userId)
          .select('id')
          .single();
        if (error) throw classifyWriteError(error);
        return data.id;
      }
    }

    if (input.setId) {
      const { data: existing } = await supabase
        .from('workout_sets')
        .select('id')
        .eq('id', input.setId)
        .eq('user_id', userId)
        .maybeSingle();
      if (existing?.id) {
        const { data, error } = await supabase
          .from('workout_sets')
          .update({ weight_kg: input.weightKg, reps: input.reps })
          .eq('id', existing.id)
          .eq('user_id', userId)
          .select('id')
          .single();
        if (error) throw classifyWriteError(error);
        return data.id;
      }
    }

    // Not found but we have a client_token → offline flush of a fresh add.
    if (input.clientToken) {
      return this.addSet({
        workoutDate: input.workoutDate,
        exerciseId: input.exerciseId,
        clientToken: input.clientToken,
        weightKg: input.weightKg,
        reps: input.reps,
      });
    }

    throw new Error('This set cannot be edited safely.');
  },

  async deleteSet(clientToken: string): Promise<void> {
    const userId = await authService.getUserId();
    const { error } = await supabase
      .from('workout_sets')
      .delete()
      .eq('client_token', clientToken)
      .eq('user_id', userId);
    if (error) throw classifyWriteError(error);
  },

  async getMemberWorkouts(
    gymId: string,
    memberId: string,
    fromDate: string,
    toDate: string,
  ): Promise<WorkoutOwnerResult<GymWorkoutSessionRow[]>> {
    const { data, error } = await supabase.rpc('get_member_workouts', {
      p_gym_id: gymId,
      p_member_id: memberId,
      p_from: fromDate,
      p_to: toDate,
    });
    if (error) return mapOwnerError(error);

    const flat = (data ?? []) as unknown as GymWorkoutFlatRow[];
    const sessions = new Map<string, GymWorkoutSessionRow>();
    const exercises = new Map<string, GymWorkoutExerciseRow>();

    for (const row of flat) {
      if (!sessions.has(row.session_id)) {
        sessions.set(row.session_id, {
          sessionId: row.session_id,
          workoutDate: row.workout_date,
          exercises: [],
        });
      }
      if (!exercises.has(row.workout_exercise_id)) {
        const exercise: GymWorkoutExerciseRow = {
          workoutExerciseId: row.workout_exercise_id,
          exerciseId: row.exercise_id,
          slug: row.exercise_slug,
          name: row.exercise_name,
          muscle: row.muscle,
          muscleGroup: row.muscle_group,
          secondaryMuscles: row.secondary_muscles ?? [],
          equipment: row.equipment,
          isUnilateral: row.is_unilateral,
          position: row.exercise_position,
          sets: [],
        };
        exercises.set(row.workout_exercise_id, exercise);
        sessions.get(row.session_id)?.exercises.push(exercise);
      }
      exercises.get(row.workout_exercise_id)?.sets.push({
        setId: row.set_id,
        setNumber: row.set_number,
        weightKg: Number(row.weight_kg),
        reps: row.reps,
        setCreatedAt: row.set_created_at,
      });
    }

    // Bug 6: deterministic ordering for exercises and sets.
    for (const session of sessions.values()) {
      session.exercises.sort((a, b) => a.position - b.position);
      for (const exercise of session.exercises) {
        exercise.sets.sort((a, b) => {
          if (a.setNumber !== b.setNumber) return a.setNumber - b.setNumber;
          return a.setCreatedAt.localeCompare(b.setCreatedAt);
        });
      }
    }

    return {
      ok: true,
      data: Array.from(sessions.values()).sort((a, b) =>
        a.workoutDate.localeCompare(b.workoutDate),
      ),
    };
  },
};