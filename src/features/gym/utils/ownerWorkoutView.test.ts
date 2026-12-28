import { describe, expect, it } from 'vitest';
import { getOwnerWorkoutViewState } from './ownerWorkoutView';

describe('owner workout view state', () => {
  it('locks without workout consent', () => {
    expect(getOwnerWorkoutViewState({
      shareWorkouts: false,
      isActive: true,
      planActive: true,
    })).toBe('not_shared');
  });
  it('shows paused for gym_paused and 0A000', () => {
    expect(getOwnerWorkoutViewState({
      shareWorkouts: true,
      isActive: true,
      planActive: true,
      errorCode: 'gym_paused',
    })).toBe('paused');
    expect(getOwnerWorkoutViewState({
      shareWorkouts: true,
      isActive: true,
      planActive: true,
      errorCode: '0A000',
    })).toBe('paused');
  });
  it('locks inactive members', () => {
    expect(getOwnerWorkoutViewState({
      shareWorkouts: true,
      isActive: false,
      planActive: true,
    })).toBe('plan_inactive');
  });
  it('allows loaded consented workouts', () => {
    expect(getOwnerWorkoutViewState({
      shareWorkouts: true,
      isActive: true,
      planActive: true,
    })).toBe('loaded');
  });
});
