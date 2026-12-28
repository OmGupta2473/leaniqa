import { describe, expect, it } from 'vitest';
import { WORKOUT_MUSCLES } from './taxonomy';
import { MUSCLE_VIEW, getMuscleView } from './muscleMapping';

describe('workout muscle mapping', () => {
  it('maps every seeded taxonomy muscle to front or back', () => {
    expect(Object.keys(MUSCLE_VIEW)).toHaveLength(23);
    for (const muscle of WORKOUT_MUSCLES) {
      expect(['front', 'back']).toContain(getMuscleView(muscle));
    }
  });

  it('uses back view for posterior muscles', () => {
    expect(getMuscleView('lats')).toBe('back');
    expect(getMuscleView('rear_delts')).toBe('back');
    expect(getMuscleView('glutes')).toBe('back');
  });

  it('uses front view for anterior muscles', () => {
    expect(getMuscleView('mid_chest')).toBe('front');
    expect(getMuscleView('biceps')).toBe('front');
    expect(getMuscleView('quads')).toBe('front');
  });
});
