import { useQueryClient } from '@tanstack/react-query';
import { useNetworkConnectivity } from '@/shared/hooks/useNetworkConnectivity';
import { offlineSyncService } from '@/shared/services/offlineSyncService';
import { workoutService } from '../services/workoutService';
import type { WorkoutSession, WorkoutSet } from '../types';

function cloneSessions(sessions: WorkoutSession[]): WorkoutSession[] {
  return sessions.map((session) => ({
    ...session,
    exercises: session.exercises.map((exercise) => ({
      ...exercise,
      sets: exercise.sets.map((set) => ({ ...set })),
    })),
  }));
}

export function useWorkoutMutations(weekStart: string) {
  const queryClient = useQueryClient();
  const isOnline = useNetworkConnectivity();
  const weekKey = ['workouts', 'week', weekStart] as const;

  const getSessions = () =>
    queryClient.getQueryData<WorkoutSession[]>(weekKey) ?? [];

  const snapshot = () =>
    cloneSessions(getSessions());

  const setSessions = (sessions: WorkoutSession[]) =>
    queryClient.setQueryData(weekKey, sessions);

  const refetchDay = () =>
    queryClient.invalidateQueries({ queryKey: weekKey });

  const addExercise = async (workoutDate: string, exerciseId: string) => {
    const previous = snapshot();
    if (!isOnline) {
      offlineSyncService.enqueue({
        type: 'ADD_WORKOUT_EXERCISE',
        payload: { workout_date: workoutDate, exercise_id: exerciseId },
      });
    } else {
      try {
        await workoutService.addExercise(workoutDate, exerciseId);
      } catch (error) {
        setSessions(previous);
        throw error;
      }
    }
    await refetchDay();
  };

  const removeExercise = async (workoutDate: string, exerciseId: string) => {
    const previous = snapshot();
    const optimistic = cloneSessions(previous);
    for (const session of optimistic) {
      if (session.workout_date === workoutDate) {
        session.exercises = session.exercises.filter(
          (exercise) => exercise.exercise_id !== exerciseId,
        );
      }
    }
    setSessions(optimistic);

    if (!isOnline) {
      offlineSyncService.enqueue({
        type: 'REMOVE_WORKOUT_EXERCISE',
        payload: { workout_date: workoutDate, exercise_id: exerciseId },
      });
      return;
    }

    try {
      await workoutService.removeExercise(workoutDate, exerciseId);
      await refetchDay();
    } catch (error) {
      setSessions(previous);
      throw error;
    }
  };

  const addSet = async (input: {
    workoutDate: string;
    exerciseId: string;
    weightKg: number;
    reps: number;
  }) => {
    const previous = snapshot();
    const clientToken = crypto.randomUUID();
    const optimistic = cloneSessions(previous);
    const session = optimistic.find((item) => item.workout_date === input.workoutDate);
    const exercise = session?.exercises.find(
      (item) => item.exercise_id === input.exerciseId,
    );
    if (exercise) {
      const nextSetNumber = exercise.sets.length === 0
        ? 1
        : Math.max(...exercise.sets.map((set) => set.set_number)) + 1;
      exercise.sets.push({
        id: `local-${clientToken}`,
        workout_exercise_id: exercise.id,
        user_id: '',
        set_number: nextSetNumber,
        weight_kg: input.weightKg,
        reps: input.reps,
        client_token: clientToken,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      setSessions(optimistic);
    }

    if (!isOnline) {
      offlineSyncService.enqueue({
        type: 'ADD_WORKOUT_SET',
        payload: {
          workout_date: input.workoutDate,
          exercise_id: input.exerciseId,
          client_token: clientToken,
          weight_kg: input.weightKg,
          reps: input.reps,
        },
      });
      return clientToken;
    }

    try {
      await workoutService.addSet({
        workoutDate: input.workoutDate,
        exerciseId: input.exerciseId,
        clientToken,
        weightKg: input.weightKg,
        reps: input.reps,
      });
      await refetchDay();
      return clientToken;
    } catch (error) {
      setSessions(previous);
      throw error;
    }
  };

  const editSet = async (input: {
    workoutDate: string;
    exerciseId: string;
    set: WorkoutSet;
    weightKg: number;
    reps: number;
  }) => {
    const previous = snapshot();
    const optimistic = cloneSessions(previous);
    for (const session of optimistic) {
      if (session.workout_date !== input.workoutDate) continue;
      for (const exercise of session.exercises) {
        if (exercise.exercise_id !== input.exerciseId) continue;
        const set = exercise.sets.find((item) =>
          item.id === input.set.id ||
          item.client_token === input.set.client_token,
        );
        if (set) {
          set.weight_kg = input.weightKg;
          set.reps = input.reps;
        }
      }
    }
    setSessions(optimistic);

    const clientToken =
      input.set.client_token ?? crypto.randomUUID();
    if (!isOnline) {
      offlineSyncService.enqueue({
        type: 'EDIT_WORKOUT_SET',
        payload: {
          workout_date: input.workoutDate,
          exercise_id: input.exerciseId,
          client_token: clientToken,
          weight_kg: input.weightKg,
          reps: input.reps,
        },
      });
      return;
    }

    try {
      await workoutService.editSet({
        workoutDate: input.workoutDate,
        exerciseId: input.exerciseId,
        clientToken,
        weightKg: input.weightKg,
        reps: input.reps,
      });
      await refetchDay();
    } catch (error) {
      setSessions(previous);
      throw error;
    }
  };

  const deleteSet = async (input: {
    workoutDate: string;
    exerciseId: string;
    set: WorkoutSet;
  }) => {
    const previous = snapshot();
    const clientToken = input.set.client_token;
    if (!clientToken) {
      throw new Error('This set cannot be deleted safely.');
    }

    const optimistic = cloneSessions(previous);
    for (const session of optimistic) {
      if (session.workout_date !== input.workoutDate) continue;
      for (const exercise of session.exercises) {
        if (exercise.exercise_id !== input.exerciseId) continue;
        exercise.sets = exercise.sets.filter(
          (set) => set.client_token !== clientToken,
        );
      }
    }
    setSessions(optimistic);

    if (!isOnline) {
      offlineSyncService.enqueue({
        type: 'DELETE_WORKOUT_SET',
        payload: {
          workout_date: input.workoutDate,
          exercise_id: input.exerciseId,
          client_token: clientToken,
        },
      });
      return;
    }

    try {
      await workoutService.deleteSet(clientToken);
      await refetchDay();
    } catch (error) {
      setSessions(previous);
      throw error;
    }
  };

  return {
    addExercise,
    removeExercise,
    addSet,
    editSet,
    deleteSet,
    refetchDay,
  };
}
