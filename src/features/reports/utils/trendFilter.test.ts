import { describe, it, expect } from 'vitest';
import { getTrendDataForToday } from '@/shared/utils/weeklyEngine';
import type { DbMealLog } from '@/shared/types/supabase';

const TODAY = '2026-10-14'; // fixed IST date
const TARGETS = { calories: 2000, protein: 150 };

function mealAt(istDate: string, overrides: Partial<DbMealLog> = {}): DbMealLog {
  const [y, m, d] = istDate.split('-').map(Number);
  const utcMs = Date.UTC(y, m - 1, d, 6, 30, 0, 0); // 12:00 IST
  return {
    user_id: 'u1',
    meal_text: 'test meal',
    calories: 2000,
    protein: 150,
    fat: 60,
    carbs: 200,
    meal_time: new Date(utcMs).toISOString(),
    ...overrides,
  };
}

describe('trend filter excludes today', () => {
  it('7-day window ends yesterday and keeps 7 points', () => {
    const result = getTrendDataForToday([], TODAY, 7, TARGETS);
    expect(result.points).toHaveLength(7);
    expect(result.points[0].date).toBe('2026-10-07');
    expect(result.points[6].date).toBe('2026-10-13');
  });

  it('30-day window ends yesterday and keeps 30 points', () => {
    const result = getTrendDataForToday([], TODAY, 30, TARGETS);
    expect(result.points).toHaveLength(30);
    expect(result.points[0].date).toBe('2026-09-14');
    expect(result.points[29].date).toBe('2026-10-13');
  });

  it('does not include today even when today has meals', () => {
    const meals = [mealAt('2026-10-14', { calories: 500 })];
    const result = getTrendDataForToday(meals, TODAY, 7, TARGETS);
    expect(result.points.some((p) => p.date === '2026-10-14')).toBe(false);
    expect(result.points[result.points.length - 1].date).toBe('2026-10-13');
  });

  it('keeps a missing day as a zero point inside the window', () => {
    const meals = [mealAt('2026-10-10', { calories: 300 })];
    const result = getTrendDataForToday(meals, TODAY, 7, TARGETS);
    const missing = result.points.find((p) => p.date === '2026-10-11');
    expect(missing).toBeDefined();
    expect(missing?.calories).toBe(0);
    expect(missing?.proteinG).toBe(0);
  });
});