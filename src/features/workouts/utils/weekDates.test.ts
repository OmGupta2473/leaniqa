import { describe, expect, it } from 'vitest';
import { getKolkataDateString } from '@/shared/utils/timezone';
import {
  getWorkoutWeekDays,
  getWorkoutWeekLabel,
  getWorkoutWeekStart,
  isFutureWorkoutDate,
} from './weekDates';

describe('workout Monday-Sunday weeks', () => {
  it('starts Monday for a Monday', () => {
    expect(getWorkoutWeekStart('2026-12-28')).toBe('2026-12-28');
  });
  it('starts Monday for a Sunday', () => {
    expect(getWorkoutWeekStart('2026-12-27')).toBe('2026-12-21');
  });
  it('returns Monday through Sunday', () => {
    expect(getWorkoutWeekDays('2026-12-28')).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
  });
  it('formats a cross-month week', () => {
    expect(getWorkoutWeekLabel('2026-12-28')).toBe('28 Dec - 3 Jan');
  });
  it('uses 23:30 IST as the same Kolkata calendar day', () => {
    expect(getKolkataDateString(new Date('2026-12-28T18:00:00Z'))).toBe('2026-12-28');
  });
  it('crosses Kolkata midnight correctly', () => {
    expect(getKolkataDateString(new Date('2026-12-27T18:29:59Z'))).toBe('2026-12-27');
    expect(getKolkataDateString(new Date('2026-12-27T18:30:00Z'))).toBe('2026-12-28');
  });
  it('flags future dates against the Kolkata date', () => {
    expect(isFutureWorkoutDate('2999-01-01')).toBe(true);
  });
});
