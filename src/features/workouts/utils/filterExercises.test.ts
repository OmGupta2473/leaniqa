import { describe, expect, it } from 'vitest';
import type { WorkoutExerciseDefinition } from '../types';
import { exerciseSearchRank, filterAndRankExercises } from './filterExercises';

const bench: WorkoutExerciseDefinition = {
  id: '1',
  slug: 'flat-barbell-bench-press',
  name: 'Flat Barbell Bench Press',
  muscle: 'mid_chest',
  muscle_group: 'chest',
  secondary_muscles: ['triceps'],
  equipment: 'barbell',
  is_unilateral: false,
  aliases: ['Bench Press'],
  created_by: null,
  created_at: '',
};

const row: WorkoutExerciseDefinition = {
  ...bench,
  id: '2',
  slug: 'seated-cable-row',
  name: 'Seated Cable Row',
  muscle: 'mid_back',
  muscle_group: 'back',
  equipment: 'cable',
  aliases: [],
};

describe('exercise filtering', () => {
  it('ranks prefix ahead of word-start and contains', () => {
    expect(exerciseSearchRank(bench, 'flat')).toBe(0);
    expect(exerciseSearchRank(bench, 'bench')).toBe(0);
    expect(exerciseSearchRank(bench, 'press')).toBe(1);
  });
  it('finds aliases', () => {
    expect(exerciseSearchRank(bench, 'bench press')).toBeLessThan(100);
  });
  it('filters group and equipment together', () => {
    expect(filterAndRankExercises([bench, row], '', 'chest', 'barbell')).toEqual([bench]);
  });
  it('ranks matching names before contains matches', () => {
    const cableCurl = {
      ...row,
      id: '3',
      slug: 'cable-bicep-curl',
      name: 'Cable Bicep Curl',
      muscle: 'biceps',
      muscle_group: 'arms',
    } as WorkoutExerciseDefinition;
    expect(filterAndRankExercises([bench, cableCurl, row], 'cable', 'all', 'any')[0].id).toBe('3');
  });
});
