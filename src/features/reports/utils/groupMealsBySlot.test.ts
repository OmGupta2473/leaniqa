import { describe, it, expect } from 'vitest';
import { groupMealsBySlot, normalizeMealSlot } from './groupMealsBySlot';
import type { DbMealLog } from '@/shared/types/supabase';

function meal(
  meal_slot: DbMealLog['meal_slot'],
  meal_time: string,
  calories = 100,
  protein = 10,
  meal_text = 'meal',
): DbMealLog {
  return {
    user_id: 'u1',
    meal_text,
    calories,
    protein,
    fat: 0,
    carbs: 0,
    meal_time,
    meal_slot,
  };
}

describe('normalizeMealSlot', () => {
  it('maps null, empty, and unknown slots to snack', () => {
    expect(normalizeMealSlot(null)).toBe('snack');
    expect(normalizeMealSlot(undefined)).toBe('snack');
    expect(normalizeMealSlot('')).toBe('snack');
    expect(normalizeMealSlot('snacks')).toBe('snack');
    expect(normalizeMealSlot('brunch')).toBe('snack');
  });

  it('keeps known slots', () => {
    expect(normalizeMealSlot('breakfast')).toBe('breakfast');
    expect(normalizeMealSlot('LUNCH')).toBe('lunch');
    expect(normalizeMealSlot('Dinner')).toBe('dinner');
    expect(normalizeMealSlot('snack')).toBe('snack');
  });
});

describe('groupMealsBySlot', () => {
  it('orders slots Breakfast -> Lunch -> Dinner -> Snack', () => {
    const meals = [
      meal('snack', '2026-10-14T10:00:00.000Z'),
      meal('dinner', '2026-10-14T12:00:00.000Z'),
      meal('lunch', '2026-10-14T08:00:00.000Z'),
      meal('breakfast', '2026-10-14T06:00:00.000Z'),
    ];
    const groups = groupMealsBySlot(meals);
    expect(groups.map((g) => g.slot)).toEqual(['breakfast', 'lunch', 'dinner', 'snack']);
  });

  it('puts a null slot into Snack', () => {
    const meals = [meal(undefined, '2026-10-14T10:00:00.000Z')];
    const groups = groupMealsBySlot(meals);
    expect(groups).toHaveLength(1);
    expect(groups[0].slot).toBe('snack');
    expect(groups[0].meals).toHaveLength(1);
  });

  it('omits slots with no meals', () => {
    const meals = [meal('breakfast', '2026-10-14T06:00:00.000Z')];
    const groups = groupMealsBySlot(meals);
    expect(groups).toHaveLength(1);
    expect(groups[0].slot).toBe('breakfast');
  });

  it('computes subtotals from the rows in each slot', () => {
    const meals = [
      meal('breakfast', '2026-10-14T06:00:00.000Z', 300, 20, 'eggs'),
      meal('breakfast', '2026-10-14T06:30:00.000Z', 200, 10, 'toast'),
      meal('lunch', '2026-10-14T12:00:00.000Z', 500, 40, 'rice'),
    ];
    const groups = groupMealsBySlot(meals);
    const breakfast = groups.find((g) => g.slot === 'breakfast')!;
    expect(breakfast.totalCalories).toBe(500);
    expect(breakfast.totalProteinG).toBe(30);
    const lunch = groups.find((g) => g.slot === 'lunch')!;
    expect(lunch.totalCalories).toBe(500);
    expect(lunch.totalProteinG).toBe(40);
  });

  it('orders meals by meal_time ascending inside each slot', () => {
    const meals = [
      meal('lunch', '2026-10-14T12:30:00.000Z', 100, 10, 'later'),
      meal('lunch', '2026-10-14T12:00:00.000Z', 100, 10, 'earlier'),
    ];
    const groups = groupMealsBySlot(meals);
    expect(groups[0].meals.map((m) => m.meal_text)).toEqual(['earlier', 'later']);
  });
});