import type { DbMealLog } from '@/shared/types/supabase';

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export const MEAL_SLOT_ORDER: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack'];

export const MEAL_SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
};

export interface GroupedMealSlot {
  slot: MealSlot;
  label: string;
  meals: DbMealLog[];
  totalCalories: number;
  totalProteinG: number;
}

export function normalizeMealSlot(slot: string | null | undefined): MealSlot {
  const s = (slot ?? '').toLowerCase().trim();
  if (s === 'breakfast' || s === 'lunch' || s === 'dinner') return s;
  return 'snack';
}

export function groupMealsBySlot(meals: DbMealLog[]): GroupedMealSlot[] {
  const buckets: Record<MealSlot, DbMealLog[]> = {
    breakfast: [],
    lunch: [],
    dinner: [],
    snack: [],
  };

  for (const meal of meals) {
    const slot = normalizeMealSlot(meal.meal_slot);
    buckets[slot].push(meal);
  }

  const groups: GroupedMealSlot[] = [];
  for (const slot of MEAL_SLOT_ORDER) {
    const rows = buckets[slot];
    if (rows.length === 0) continue;

    rows.sort(
      (a, b) => new Date(a.meal_time).getTime() - new Date(b.meal_time).getTime(),
    );

    const totalCalories = rows.reduce((sum, m) => sum + m.calories, 0);
    const totalProteinG = rows.reduce((sum, m) => sum + m.protein, 0);

    groups.push({
      slot,
      label: MEAL_SLOT_LABELS[slot],
      meals: rows,
      totalCalories,
      totalProteinG,
    });
  }

  return groups;
}