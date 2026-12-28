import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  createWorkoutCacheSnapshot,
  restoreWorkoutCache,
  invalidateWorkoutCache,
} from './workoutCache';

describe('workout cache optimistic helpers', () => {
  it('rolls back an optimistic workout cache update', () => {
    const client = new QueryClient();
    const key = ['workouts', 'week', '2026-12-28'];
    client.setQueryData(key, [{ id: 'session-1' }]);
    const snapshot = createWorkoutCacheSnapshot<unknown[]>(client, key);

    client.setQueryData(key, []);
    expect(client.getQueryData(key)).toEqual([]);
    restoreWorkoutCache(client, key, snapshot);
    expect(client.getQueryData(key)).toEqual([{ id: 'session-1' }]);
  });

  it('invalidates the workout cache after a successful write', async () => {
    const client = new QueryClient();
    const key = ['workouts', 'week', '2026-12-28'];
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    await invalidateWorkoutCache(client, key);
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: key });
  });
});
