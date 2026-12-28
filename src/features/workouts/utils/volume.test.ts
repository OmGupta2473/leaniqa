import { describe, expect, it } from 'vitest';
import type { WorkoutSession } from '../types';
import { calculateSetVolume, calculateWorkoutSummary } from './volume';

describe('workout volume', () => {
  it('calculates set volume', () => {
    expect(calculateSetVolume(40, 8)).toBe(320);
    expect(calculateSetVolume(42.5, 5)).toBe(212.5);
  });

  it('sums exercise and set totals', () => {
    const sessions = [{
      exercises: [{
        sets: [
          { weight_kg: 40, reps: 8 },
          { weight_kg: 42.5, reps: 5 },
        ],
      }],
    }] as WorkoutSession[];
    expect(calculateWorkoutSummary(sessions)).toEqual({
      exerciseCount: 1,
      setCount: 2,
      totalVolumeKg: 532.5,
    });
  });
});
