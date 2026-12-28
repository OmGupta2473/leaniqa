import {
  getKolkataDateString,
  shiftKolkataDateString,
} from '@/shared/utils/timezone';

export function getWorkoutWeekStart(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayOfWeek = date.getUTCDay();
  const mondayOffset = (dayOfWeek + 6) % 7;
  return shiftKolkataDateString(dateKey, -mondayOffset);
}

export function getWorkoutWeekDays(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, index) =>
    shiftKolkataDateString(weekStart, index),
  );
}

export function getWorkoutWeekLabel(weekStart: string): string {
  const days = getWorkoutWeekDays(weekStart);
  const start = new Date(
    Date.UTC(
      Number(days[0].slice(0, 4)),
      Number(days[0].slice(5, 7)) - 1,
      Number(days[0].slice(8, 10)),
    ),
  );
  const end = new Date(
    Date.UTC(
      Number(days[6].slice(0, 4)),
      Number(days[6].slice(5, 7)) - 1,
      Number(days[6].slice(8, 10)),
    ),
  );
  const month = new Intl.DateTimeFormat('en-IN', {
    month: 'short',
    timeZone: 'UTC',
  });
  if (start.getUTCMonth() === end.getUTCMonth()) {
    return `${start.getUTCDate()} - ${end.getUTCDate()} ${month.format(end)}`;
  }
  return `${start.getUTCDate()} ${month.format(start)} - ${end.getUTCDate()} ${month.format(end)}`;
}

export function isFutureWorkoutDate(dateKey: string): boolean {
  return dateKey > getKolkataDateString();
}
