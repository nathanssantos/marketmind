import { TIME_MS } from '@marketmind/types';

const NOON_HOUR = 12;
const HOURS_PER_DAY = 24;
const MINUTES_PER_HOUR = 60;

export const dayKeyInTz = (instant: Date, tz: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);

export const startOfDayInTz = (instant: Date, tz: string): Date => {
  const [y = 0, m = 0, d = 0] = dayKeyInTz(instant, tz).split('-').map(Number);

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(Date.UTC(y, m - 1, d, NOON_HOUR, 0, 0));
  const valueOf = (type: 'hour' | 'minute'): number => parseInt(parts.find((part) => part.type === type)?.value ?? '', 10);
  const minutesInTz = (valueOf('hour') % HOURS_PER_DAY) * MINUTES_PER_HOUR + valueOf('minute');
  const offsetMin = minutesInTz - NOON_HOUR * MINUTES_PER_HOUR;

  return new Date(Date.UTC(y, m - 1, d) - offsetMin * TIME_MS.MINUTE);
};

export const startOfDayAgoInTz = (daysAgo: number, tz: string, now = new Date()): Date => {
  const todayStart = startOfDayInTz(now, tz);
  return new Date(todayStart.getTime() - daysAgo * TIME_MS.DAY);
};

const DAYS_BEFORE_TODAY = { day: 0, week: 6, month: 29 } as const;

export type AnalyticsPeriod = keyof typeof DAYS_BEFORE_TODAY;

export const startOfPeriodInTz = (period: AnalyticsPeriod, tz: string, now = new Date()): Date =>
  startOfDayAgoInTz(DAYS_BEFORE_TODAY[period], tz, now);

export const countCalendarDays = (from: Date, to: Date, tz: string): number =>
  Math.round((startOfDayInTz(to, tz).getTime() - startOfDayInTz(from, tz).getTime()) / TIME_MS.DAY) + 1;
