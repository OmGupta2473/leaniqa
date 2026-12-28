export type OwnerWorkoutViewState =
  | 'loaded'
  | 'paused'
  | 'not_shared'
  | 'plan_inactive';

export function getOwnerWorkoutViewState(input: {
  shareWorkouts: boolean;
  isActive: boolean;
  planActive: boolean;
  errorCode?: string;
}): OwnerWorkoutViewState {
  if (
    input.errorCode === 'gym_paused' ||
    input.errorCode === '0A000'
  ) return 'paused';
  if (!input.shareWorkouts) return 'not_shared';
  if (!input.isActive || !input.planActive) return 'plan_inactive';
  return 'loaded';
}
