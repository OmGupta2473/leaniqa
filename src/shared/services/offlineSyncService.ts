import { mealService } from '@/features/nutrition/services/mealService';
import { profileService } from '@/features/profile/services/profileService';
import { weightService } from '@/features/progress/services/weightService';
import { workoutService } from '@/features/workouts/services/workoutService';
import { queryClient } from '@/app/query/queryClient';
import { devLog, devWarn } from '@/shared/utils/logger';
import { getSessionUserId } from '@/shared/utils/sessionUser';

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
        void this.flush();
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

    for (const action of queue) {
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
          if (payload.updates) {
            await profileService.updateProfile(payload.updates);
          }
          await weightService.addWeightLog(
            { weight: payload.weight, date: payload.date },
            payload.showAdvanced,
          );
        } else if (action.type === 'ADD_WORKOUT_EXERCISE') {
          const payload = action.payload as AddWorkoutExercisePayload;
          await workoutService.addExercise(payload.workout_date, payload.exercise_id);
        } else if (action.type === 'REMOVE_WORKOUT_EXERCISE') {
          const payload = action.payload as RemoveWorkoutExercisePayload;
          await workoutService.removeExercise(payload.workout_date, payload.exercise_id);
        } else if (action.type === 'ADD_WORKOUT_SET') {
          const payload = action.payload as AddWorkoutSetPayload;
          await workoutService.addSet({
            workoutDate: payload.workout_date,
            exerciseId: payload.exercise_id,
            clientToken: payload.client_token,
            weightKg: payload.weight_kg,
            reps: payload.reps,
          });
        } else if (action.type === 'EDIT_WORKOUT_SET') {
          const payload = action.payload as EditWorkoutSetPayload;
          await workoutService.editSet({
            workoutDate: payload.workout_date,
            exerciseId: payload.exercise_id,
            clientToken: payload.client_token,
            weightKg: payload.weight_kg,
            reps: payload.reps,
          });
        } else if (action.type === 'DELETE_WORKOUT_SET') {
          const payload = action.payload as DeleteWorkoutSetPayload;
          await workoutService.deleteSet(payload.client_token);
        }
      } catch (err: unknown) {
        const error =
          err instanceof Error
            ? err
            : typeof err === 'object' && err !== null
              ? new Error(
                  'message' in err && typeof err.message === 'string'
                    ? err.message
                    : 'Workout action failed',
                )
              : new Error('Workout action failed');
        const status =
          typeof err === 'object' && err !== null && 'status' in err
            ? Number(err.status)
            : undefined;
        devWarn('Failed to sync offline action', { action, error: error.message });
        // Keep in queue if it's a network error
        if (
          error.message.toLowerCase().includes('network') ||
          error.message.toLowerCase().includes('failed to fetch') ||
          error instanceof TypeError ||
          status >= 500
        ) {
          newQueue.push(action);
          hadNetworkError = true;
        } else {
          if (typeof window !== 'undefined') {
            window.dispatchEvent(
              new CustomEvent('lean-iqa-offline-action-dropped', {
                detail: {
                  message: error.message,
                  workout_date:
                    typeof action.payload === 'object' &&
                    action.payload !== null &&
                    'workout_date' in action.payload &&
                    typeof action.payload.workout_date === 'string'
                      ? action.payload.workout_date
                      : undefined,
                  exercise_id:
                    typeof action.payload === 'object' &&
                    action.payload !== null &&
                    'exercise_id' in action.payload &&
                    typeof action.payload.exercise_id === 'string'
                      ? action.payload.exercise_id
                      : undefined,
                },
              }),
            );
          }
        }
      }
    }

    // Do not recreate User A's queue after a sign-out or account switch.
    if (getSessionUserId() !== userId) {
      isSyncing = false;
      return;
    }

    if (newQueue.length !== queue.length) {
      saveQueueForUser(userId, newQueue);
      // Re-fetch meals to show synced data
      queryClient.invalidateQueries({ queryKey: ['meals'] });
      queryClient.invalidateQueries({ queryKey: ['goal'] });
      queryClient.invalidateQueries({ queryKey: ['workouts'] });
    }

    isSyncing = false;

    if (hadNetworkError && navigator.onLine) {
        // Schedule next sync with exponential backoff
        retryAttempt++;
        const backoffMs = Math.min(1000 * (2 ** retryAttempt), 5 * 60 * 1000); // Max 5 mins
        devLog(`Sync failed, retrying in ${backoffMs}ms`);
        if (syncTimeoutId) window.clearTimeout(syncTimeoutId);
        syncTimeoutId = window.setTimeout(() => void this.flush(), backoffMs);
    } else if (!hadNetworkError) {
        // Success
        retryAttempt = 0;
        if (syncTimeoutId) window.clearTimeout(syncTimeoutId);
        syncTimeoutId = null;
    }
  }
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
