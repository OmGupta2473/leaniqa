import { describe, it, expect } from 'vitest';
import { buildDetailChartData, computeFetchWindow, safeKolkataDateString } from './detailChartData';

describe('buildDetailChartData', () => {
  const metrics = [
    { date: '2026-11-11', actual_calories: 1842, actual_protein: 72, target_calories: 2000, target_protein: 125 },
    { date: '2026-11-15', actual_calories: 2114, actual_protein: 108.1, target_calories: 2000, target_protein: 125 },
    { date: '2026-11-16', actual_calories: 2004, actual_protein: 81.4, target_calories: 2000, target_protein: 125 },
  ];
  const meals = [
    { meal_time: '2026-11-15T08:00:00+05:30', calories: 1000, protein: 50, fat: 30, carbs: 100 },
    { meal_time: '2026-11-15T13:00:00+05:30', calories: 1114, protein: 58.1, fat: 40, carbs: 120 },
    { meal_time: '2026-11-16T08:00:00+05:30', calories: 2004, protein: 81.4, fat: 60, carbs: 200 },
  ];

  it('calories: uses meals for in-window days', () => {
    const r = buildDetailChartData({ metrics, meals, macro: 'calories', inWindowStartDate: '2026-11-15', fallbackTarget: 2000 });
    expect(r.find(x => x.date === '2026-11-15')?.actual).toBe(2114);
    expect(r.find(x => x.date === '2026-11-16')?.actual).toBe(2004);
  });

  it('calories: preserves daily_metrics.actual_calories for out-of-window days', () => {
    const r = buildDetailChartData({ metrics, meals, macro: 'calories', inWindowStartDate: '2026-11-15', fallbackTarget: 2000 });
    expect(r.find(x => x.date === '2026-11-11')?.actual).toBe(1842);
  });

  it('protein: uses meals for in-window days', () => {
    const r = buildDetailChartData({ metrics, meals, macro: 'protein', inWindowStartDate: '2026-11-15', fallbackTarget: 125 });
    expect(r.find(x => x.date === '2026-11-15')?.actual).toBe(108.1);
  });

  it('protein: preserves daily_metrics.actual_protein for out-of-window days', () => {
    const r = buildDetailChartData({ metrics, meals, macro: 'protein', inWindowStartDate: '2026-11-15', fallbackTarget: 125 });
    expect(r.find(x => x.date === '2026-11-11')?.actual).toBe(72);
  });

  it('fat: uses meals for in-window days', () => {
    const r = buildDetailChartData({ metrics, meals, macro: 'fat', inWindowStartDate: '2026-11-15', fallbackTarget: 60 });
    expect(r.find(x => x.date === '2026-11-15')?.actual).toBe(70);
  });

  it('fat: returns null (no data) for out-of-window days - never 0, never protein', () => {
    const r = buildDetailChartData({ metrics, meals, macro: 'fat', inWindowStartDate: '2026-11-15', fallbackTarget: 60 });
    expect(r.find(x => x.date === '2026-11-11')?.actual).toBeNull();
  });

  it('carbs: uses meals for in-window days', () => {
    const r = buildDetailChartData({ metrics, meals, macro: 'carbs', inWindowStartDate: '2026-11-15', fallbackTarget: 220 });
    expect(r.find(x => x.date === '2026-11-15')?.actual).toBe(220);
  });

  it('carbs: returns null (no data) for out-of-window days - never 0, never protein', () => {
    const r = buildDetailChartData({ metrics, meals, macro: 'carbs', inWindowStartDate: '2026-11-15', fallbackTarget: 220 });
    expect(r.find(x => x.date === '2026-11-11')?.actual).toBeNull();
  });
});

describe('computeFetchWindow', () => {
  it('chart range + buffer when goal.created_at is known', () => {
    const { fromDate, toDate } = computeFetchWindow('2026-11-11', '2026-12-21');
    expect(toDate).toBe('2026-12-21');
    expect(fromDate).toBe('2026-11-04'); // 7 days before chart start
  });

  it('default range + buffer when goal.created_at is missing', () => {
    const { fromDate, toDate } = computeFetchWindow(null, '2026-12-21');
    expect(toDate).toBe('2026-12-21');
    expect(fromDate).toBe('2026-09-15'); // 90 + 7 = 97 days back
  });
  describe('safeKolkataDateString', () => {
  it('returns null for null', () => {
    expect(safeKolkataDateString(null)).toBeNull();
  });

  it('returns null for undefined', () => {
    expect(safeKolkataDateString(undefined)).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(safeKolkataDateString('')).toBeNull();
  });

  it('returns null for invalid date string', () => {
    expect(safeKolkataDateString('not-a-date')).toBeNull();
  });

  it('returns null for Invalid Date instance', () => {
    expect(safeKolkataDateString(new Date('invalid'))).toBeNull();
  });

  it('returns the IST date for a valid ISO string', () => {
    expect(safeKolkataDateString('2026-11-11T12:00:00Z')).toBe('2026-11-11');
  });

  it('returns the IST date for a Date instance', () => {
    expect(safeKolkataDateString(new Date('2026-11-11T12:00:00Z'))).toBe('2026-11-11');
  });

  it('handles the IST midnight boundary (18:30Z rolls to next day)', () => {
    expect(safeKolkataDateString('2026-11-10T18:30:00Z')).toBe('2026-11-11');
  });

  it('handles the IST midnight boundary (18:00Z stays same day)', () => {
    expect(safeKolkataDateString('2026-11-10T18:00:00Z')).toBe('2026-11-10');
  });
});
});