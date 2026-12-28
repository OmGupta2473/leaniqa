import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WORKOUT_EQUIPMENT, WORKOUT_MUSCLE_GROUPS, WORKOUT_MUSCLES } from './taxonomy';

describe('workout seed taxonomy completeness', () => {
  it('contains all 23 muscles, 8 groups and 7 equipment values', () => {
    expect(WORKOUT_MUSCLES).toHaveLength(23);
    expect(WORKOUT_MUSCLE_GROUPS).toHaveLength(8);
    expect(WORKOUT_EQUIPMENT).toHaveLength(7);
  });

  it('every seed exercise has valid muscle, group and equipment', () => {
    const seed = readFileSync(
      resolve(process.cwd(), 'supabase/migrations/20261227000001_workout_exercises_seed.sql'),
      'utf8',
    );
    const lines = seed
      .split('\n')
      .filter((line) => /^\s*\('[a-z0-9-]+',/.test(line));
    expect(lines.length).toBeGreaterThan(200);

    for (const line of lines) {
      const slug = line.match(/^\s*\('([a-z0-9-]+)'/)?.[1];
      const muscle = line.match(/'(upper_chest|mid_chest|lower_chest|lats|mid_back|traps|lower_back|front_delts|side_delts|rear_delts|biceps|triceps|forearms|upper_abs|lower_abs|obliques|core|quads|hamstrings|adductors|abductors|glutes|calves)'/)?.[1];
      const group = line.match(/'(chest|back|shoulders|arms|abs|legs|glutes|calves)'/)?.[1];
      const equipment = line.match(/'(barbell|dumbbell|cable|machine|smith|bodyweight|other)'/)?.[1];
      expect(slug, `invalid seed slug: ${line}`).toBeTruthy();
      expect(muscle, `invalid seed muscle: ${line}`).toBeTruthy();
      expect(group, `invalid seed muscle group: ${line}`).toBeTruthy();
      expect(equipment, `invalid seed equipment: ${line}`).toBeTruthy();
      if (!muscle || !group || !equipment) continue;
      expect(WORKOUT_MUSCLES).toContain(muscle);
      expect(WORKOUT_MUSCLE_GROUPS).toContain(group);
      expect(WORKOUT_EQUIPMENT).toContain(equipment);
    }
  });
});
