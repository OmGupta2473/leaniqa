import {
  getKolkataDateString,
  shiftKolkataDateString,
} from '@/shared/utils/timezone';
import {
  DETAIL_CHART_FETCH_BUFFER_DAYS,
  DETAIL_CHART_DEFAULT_RANGE_DAYS,
} from '../constants/detailChart';

export type MacroKey = 'calories' | 'protein' | 'fat' | 'carbs';

const ACTUAL_COLUMN_BY_MACRO: Record<MacroKey, 'actual_calories' | 'actual_protein' | null> = {
  calories: 'actual_calories',
  protein: 'actual_protein',
  fat: null,
  carbs: null,
};

const TARGET_COLUMN_BY_MACRO: Record<MacroKey, 'target_calories' | 'target_protein' | null> = {
  calories: 'target_calories',
  protein: 'target_protein',
  fat: null,
  carbs: null,
};

export interface DailyMetricRow {
  date: string;
  actual_calories?: number | null;
  actual_protein?: number | null;
  target_calories?: number | null;
  target_protein?: number | null;
}

export interface MealRow {
  meal_time: string;
  calories: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface ChartPoint {
  date: string;
  actual: number | null;
  target: number;
}

export interface FetchWindow {
  fromDate: string;
  toDate: string;
}

// IST calendar date (YYYY-MM-DD) of `value`, or null if the value cannot be
// parsed into a valid Date. Never throws. Use this in place of
// getKolkataDateString(new Date(x)) so a malformed timestamp cannot take
// down a render (getKolkataDateString throws RangeError on Invalid Date).
export function safeKolkataDateString(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return null;
  return getKolkataDateString(date);
}

// Chart range = goal.created_at -> today. Fetch = chart range + buffer.
export function computeFetchWindow(
  chartStartDate: string | null,
  todayStr: string,
): FetchWindow {
  const fromDate = chartStartDate
    ? shiftKolkataDateString(chartStartDate, -DETAIL_CHART_FETCH_BUFFER_DAYS)
    : shiftKolkataDateString(
        todayStr,
        -(DETAIL_CHART_DEFAULT_RANGE_DAYS + DETAIL_CHART_FETCH_BUFFER_DAYS),
      );
  return { fromDate, toDate: todayStr };
}

export function buildDetailChartData(args: {
  metrics: DailyMetricRow[];
  meals: MealRow[];
  macro: MacroKey;
  inWindowStartDate: string;
  fallbackTarget: number;
}): ChartPoint[] {
  const { metrics, meals, macro, inWindowStartDate, fallbackTarget } = args;
  const actualColumn = ACTUAL_COLUMN_BY_MACRO[macro];
  const targetColumn = TARGET_COLUMN_BY_MACRO[macro];

  const mealsByDate = new Map<string, number>();
  for (const m of meals) {
    const date = safeKolkataDateString(m.meal_time);
    if (date === null) continue;
    const val = (m as unknown as Record<string, unknown>)[macro];
    if (typeof val !== 'number') continue;
    mealsByDate.set(date, (mealsByDate.get(date) ?? 0) + val);
  }

  const byDate = new Map<string, ChartPoint>();

  for (const row of metrics) {
    const date = row.date;
    const inWindow = date >= inWindowStartDate;

    let actual: number | null;
    if (inWindow) {
      actual = mealsByDate.get(date) ?? 0;
    } else if (actualColumn) {
      const v = (row as unknown as Record<string, unknown>)[actualColumn];
      actual = typeof v === 'number' ? v : null;
    } else {
      actual = null;
    }

    let target: number;
    if (targetColumn) {
      const v = (row as unknown as Record<string, unknown>)[targetColumn];
      target = typeof v === 'number' ? v : fallbackTarget;
    } else {
      target = fallbackTarget;
    }

    byDate.set(date, { date, actual, target });
  }

  for (const [date, value] of mealsByDate.entries()) {
    if (!byDate.has(date)) {
      byDate.set(date, { date, actual: value, target: fallbackTarget });
    }
  }

  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}