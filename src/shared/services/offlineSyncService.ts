import { mealService } from '@/features/nutrition/services/mealService';
import { profileService } from '@/features/profile/services/profileService';
import { weightService } from '@/features/progress/services/weightService';
import { workoutService } from '@/features/workouts/services/workoutService';
import { queryClient } from '@/app/query/queryClient';
import { devLog, devWarn } from '@/shared/utils/logger';
import { getSessionUserId } from '@/shared/utils/sessionUser';
import {
  replayWorkoutSetActions,
  replayWorkoutExerciseActions,
  type WorkoutSetOfflineAction,
  type WorkoutExerciseOfflineAction,
} from '@/features/workouts/offlineActions';

const LEGACY_QUEUE_KEY = 'LEANIQA_OFFLINE_QUEUE';
const QUEUE_KEY_PREFIX = `${LEGACY_QUEUE_KEY}:`;
const LEGACY_PENDING_QUEUE_KEY = `${QUEUE_KEY_PREFIX}legacy-pending`;

export interface WorkoutOfflinePayloadBase {
  workout_date: string;
  exercise_id: string;
}

export interface AddWorkoutExercisePayload extends WorkoutOfflinePayloadBase {}

export interface RemoveWorkoutExercisePayload extends WorkoutOfflinePayloadBase {}

export interface AddWorkoutSetPayload extends WorkoutOfflinePayloadBase {
  client_token: string;
  weight_kg: number;
  reps: number;
}

export interface EditWorkoutSetPayload extends WorkoutOfflinePayloadBase {
  client_token: string;
  weight_kg: number;
  reps: number;
}

export interface DeleteWorkoutSetPayload {
  workout_date: string;
  exercise_id: string;
  client_token: string;
}

export type WorkoutOfflineActionType =
  | 'ADD_WORKOUT_EXERCISE'
  | 'REMOVE_WORKOUT_EXERCISE'
  | 'ADD_WORKOUT_SET'
  | 'EDIT_WORKOUT_SET'
  | 'DELETE_WORKOUT_SET';

interface OfflineAction {
  id: string;
  user_id: string;
  type:
    | 'ADD_MEAL'
    | 'SAVE_GOAL'
    | 'DELETE_MEAL'
    | 'ADD_WEIGHT'
    | WorkoutOfflineActionType;
  payload: unknown;
  timestamp: number;
}

let syncTimeoutId: number | null = null;
let retryAttempt = 0;
let isSyncing = false;
let hasMigratedLegacyQueue = false;

function queueKeyForUser(userId: string): string {
  return `${QUEUE_KEY_PREFIX}${userId}`;
}

function migrateLegacyQueue(): void {
  if (hasMigratedLegacyQueue || typeof window === 'undefined') return;

  const legacyQueue = window.localStorage.getItem(LEGACY_QUEUE_KEY);
  if (legacyQueue === null) {
    hasMigratedLegacyQueue = true;
    return;
  }

  // An unauthenticated legacy queue cannot safely be attributed to a user.
  if (!getSessionUserId()) return;

  try {
    if (window.localStorage.getItem(LEGACY_PENDING_QUEUE_KEY) === null) {
      window.localStorage.setItem(LEGACY_PENDING_QUEUE_KEY, legacyQueue);
    }
    window.localStorage.removeItem(LEGACY_QUEUE_KEY);
    hasMigratedLegacyQueue = true;
    devWarn('Legacy offline queue moved to legacy-pending; it will not be replayed automatically.');
  } catch {
    // Leave the legacy queue intact so a later authenticated read can retry.
  }
}

function getQueueForUser(userId: string): OfflineAction[] {
  if (typeof window === 'undefined') return [];
  migrateLegacyQueue();

  try {
    const data = window.localStorage.getItem(queueKeyForUser(userId));
    const queue: OfflineAction[] = data ? JSON.parse(data) : [];
    return queue.filter((action) => action.user_id === userId);
  } catch {
    return [];
  }
}

function saveQueueForUser(userId: string, queue: OfflineAction[]): void {
  window.localStorage.setItem(queueKeyForUser(userId), JSON.stringify(queue));
}

export const offlineSyncService = {
  getQueue(): OfflineAction[] {
    const userId = getSessionUserId();
    if (!userId) return [];
    return getQueueForUser(userId);
  },

  enqueue(action: Omit<OfflineAction, 'id' | 'timestamp' | 'user_id'>): void {
    const userId = getSessionUserId();
    if (!userId) {
      if (import.meta.env.DEV) devWarn('Offline action ignored because there is no active session user.');
      return;
    }

    const queue = getQueueForUser(userId);
    queue.push({
      ...action,
      id: crypto.randomUUID(),
      user_id: userId,
      timestamp: Date.now(),
    });
    saveQueueForUser(userId, queue);
    
    // Attempt to flush immediately if online
    if (typeof window !== 'undefined' && navigator.onLine) {
      void offlineSyncService.flush();
    }
  },

  clearQueueForUser(userId: string | null | undefined): void {
    if (typeof window === 'undefined' || !userId) return;
    window.localStorage.removeItem(queueKeyForUser(userId));
  },

  async flush(): Promise<void> {
    const userId = getSessionUserId();
    if (!userId || typeof window === 'undefined' || !navigator.onLine) return;
    if (isSyncing) return;

    const queue = getQueueForUser(userId);
    if (queue.length === 0) {
      retryAttempt = 0;
      return;
    }

    isSyncing = true;
    devLog(`Flushing offline queue (${queue.length} items), attempt ${retryAttempt + 1}`);

    const newQueue: OfflineAction[] = [];
    let hadNetworkError = false;

    const classify = (err: unknown): 'retry' | 'drop' => {
      const error = err instanceof Error ? err : new Error(String(err));
      const msg = error.message.toLowerCase();
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      const status =
        typeof err === 'object' && err !== null && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : undefined;
      if (
        msg.includes('network') ||
        msg.includes('failed to fetch') ||
        err instanceof TypeError
      ) {
        return 'retry';
      }
      // Bug 13: Postgres 5xxxxx and connection classes (08xxx) are retryable.
      if (code.startsWith('5') || code.startsWith('08')) return 'retry';
      if (status !== undefined && !Number.isNaN(status) && status >= 500) return 'retry';
      return 'drop';
    };

    const emitDrop = (action: OfflineAction, err: unknown) => {
      if (typeof window === 'undefined') return;
      const message = err instanceof Error ? err.message : 'Action failed';
      const payload = action.payload as Record<string, unknown> | null;
      window.dispatchEvent(
        new CustomEvent('lean-iqa-offline-action-dropped', {
          detail: {
            message,
            workout_date:
              payload && typeof payload.workout_date === 'string'
                ? payload.workout_date
                : undefined,
            exercise_id:
              payload && typeof payload.exercise_id === 'string'
                ? payload.exercise_id
                : undefined,
          },
        }),
      );
    };

    // Partition: non-workout actions execute sequentially; workout actions
    // collapse before execution (Bug 2: delete-then-edit must not resurrect).
    const workoutSetTypes = new Set([
      'ADD_WORKOUT_SET',
      'EDIT_WORKOUT_SET',
      'DELETE_WORKOUT_SET',
    ]);
    const workoutExerciseTypes = new Set([
      'ADD_WORKOUT_EXERCISE',
      'REMOVE_WORKOUT_EXERCISE',
    ]);

    const nonWorkoutActions: OfflineAction[] = [];
    const workoutExerciseActions: OfflineAction[] = [];
    const workoutSetActions: OfflineAction[] = [];

    for (const action of queue) {
      if (workoutSetTypes.has(action.type)) workoutSetActions.push(action);
      else if (workoutExerciseTypes.has(action.type)) workoutExerciseActions.push(action);
      else nonWorkoutActions.push(action);
    }

    for (const action of nonWorkoutActions) {
      try {
        if (action.type === 'ADD_MEAL') {
          await mealService.addMeal(action.payload as Parameters<typeof mealService.addMeal>[0]);
        } else if (action.type === 'SAVE_GOAL') {
          await profileService.upsertGoal(action.payload as Parameters<typeof profileService.upsertGoal>[0]);
        } else if (action.type === 'DELETE_MEAL') {
          await mealService.deleteMeal(action.payload as string);
        } else if (action.type === 'ADD_WEIGHT') {
          const payload = action.payload as {
            weight: number;
            date: string;
            updates?: Parameters<typeof profileService.updateProfile>[0];
            showAdvanced?: boolean;
          };
          if (payload.updates) await profileService.updateProfile(payload.updates);
          await weightService.addWeightLog(
            { weight: payload.weight, date: payload.date },
            payload.showAdvanced,
          );
        }
      } catch (err) {
        if (classify(err) === 'retry') {
          newQueue.push(action);
          hadNetworkError = true;
        } else {
          emitDrop(action, err);
        }
      }
    }

    // Collapse exercise actions
    const collapsedExercises = replayWorkoutExerciseActions(
      workoutExerciseActions as unknown as WorkoutExerciseOfflineAction[],
    );
    const removedKeys = new Set<string>();
    for (const ex of collapsedExercises) {
      if (ex.removed) removedKeys.add(`${ex.workoutDate}:${ex.exerciseId}`);
    }

    for (const ex of collapsedExercises) {
      const groupOriginal = workoutExerciseActions.filter((a) => {
        const p = a.payload as { workout_date?: string; exercise_id?: string };
        return p.workout_date === ex.workoutDate && p.exercise_id === ex.exerciseId;
      });
      try {
        if (ex.removed) await workoutService.removeExercise(ex.workoutDate, ex.exerciseId);
        else await workoutService.addExercise(ex.workoutDate, ex.exerciseId);
      } catch (err) {
        if (classify(err) === 'retry') {
          newQueue.push(...groupOriginal);
          hadNetworkError = true;
        } else {
          for (const a of groupOriginal) emitDrop(a, err);
        }
      }
    }

    // Collapse set actions, dropping any whose exercise was removed
    const relevantSetActions = workoutSetActions.filter((a) => {
      const p = a.payload as { workout_date?: string; exercise_id?: string };
      return !removedKeys.has(`${p.workout_date}:${p.exercise_id}`);
    });
    const collapsedSets = replayWorkoutSetActions(
      relevantSetActions as unknown as WorkoutSetOfflineAction[],
    );

    for (const set of collapsedSets) {
      const groupOriginal = workoutSetActions.filter((a) => {
        const p = a.payload as { client_token?: string };
        return p.client_token === set.clientToken;
      });
      try {
        if (set.deleted) {
          await workoutService.deleteSet(set.clientToken);
        } else {
          // editSet is upsert-by-client-token: covers both new adds and updates.
          await workoutService.editSet({
            workoutDate: set.workoutDate,
            exerciseId: set.exerciseId,
            clientToken: set.clientToken,
            weightKg: set.weightKg,
            reps: set.reps,
          });
        }
      } catch (err) {
        if (classify(err) === 'retry') {
          newQueue.push(...groupOriginal);
          hadNetworkError = true;
        } else {
          for (const a of groupOriginal) emitDrop(a, err);
        }
      }
    }

    if (getSessionUserId() !== userId) {
      isSyncing = false;
      return;
    }

    if (newQueue.length !== queue.length) {
      saveQueueForUser(userId, newQueue);
      // Bug 12: narrow invalidation so a member-side flush never touches
      // the ownerWorkouts cache (or any other query it shouldn't).
      queryClient.invalidateQueries({ queryKey: ['workouts', 'week'] });
      queryClient.invalidateQueries({ queryKey: ['workouts', 'last-times'] });
      queryClient.invalidateQueries({ queryKey: ['workouts', 'recent-exercises'] });
      queryClient.invalidateQueries({ queryKey: ['meals'] });
      queryClient.invalidateQueries({ queryKey: ['goal'] });
    }

    isSyncing = false;

    if (hadNetworkError && navigator.onLine) {
      retryAttempt++;
      const backoffMs = Math.min(1000 * (2 ** retryAttempt), 5 * 60 * 1000);
      devLog(`Sync failed, retrying in ${backoffMs}ms`);
      if (syncTimeoutId) window.clearTimeout(syncTimeoutId);
      syncTimeoutId = window.setTimeout(() => void offlineSyncService.flush(), backoffMs);
    } else if (!hadNetworkError) {
      retryAttempt = 0;
      if (syncTimeoutId) window.clearTimeout(syncTimeoutId);
      syncTimeoutId = null;
    }
  },
};

// Listen for online event to flush
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    retryAttempt = 0;
    if (syncTimeoutId) {
        window.clearTimeout(syncTimeoutId);
        syncTimeoutId = null;
    }
    void offlineSyncService.flush();
  });
}

export const offlineQueueStorage = {
  legacyKey: LEGACY_QUEUE_KEY,
  legacyPendingKey: LEGACY_PENDING_QUEUE_KEY,
  keyForUser: queueKeyForUser,
};
