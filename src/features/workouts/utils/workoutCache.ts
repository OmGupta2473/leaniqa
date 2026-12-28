import type { QueryClient, QueryKey } from '@tanstack/react-query';

export interface WorkoutCacheSnapshot<T> {
  previous: T | undefined;
}

export function createWorkoutCacheSnapshot<T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
): WorkoutCacheSnapshot<T> {
  return {
    previous: queryClient.getQueryData<T>(queryKey),
  };
}

export function restoreWorkoutCache<T>(
  queryClient: QueryClient,
  queryKey: QueryKey,
  snapshot: WorkoutCacheSnapshot<T>,
): void {
  if (snapshot.previous === undefined) {
    queryClient.removeQueries({ queryKey, exact: true });
  } else {
    queryClient.setQueryData(queryKey, snapshot.previous);
  }
}

export function invalidateWorkoutCache(
  queryClient: QueryClient,
  queryKey: QueryKey,
): Promise<void> {
  return queryClient.invalidateQueries({ queryKey }).then(() => undefined);
}
