
const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_MIN = 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

export const startOfDayInTz = (instant: Date, tz: string): Date => {
  const dayKey = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
  const [y = 0, m = 0, d = 0] = dayKey.split('-').map(Number);

  const probeUtc = Date.UTC(y, m - 1, d, 12, 0, 0);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(probeUtc);
  const tzHour = parseInt(parts.find((p) => p.type === 'hour')!.value, 10) % 24;
  const tzMin = parseInt(parts.find((p) => p.type === 'minute')!.value, 10);

  const offsetMin = tzHour * 60 + tzMin - 720;

  return new Date(Date.UTC(y, m - 1, d) - offsetMin * MS_PER_MIN);
};

export const startOfDayAgoInTz = (daysAgo: number, tz: string, now = new Date()): Date => {
  const todayStart = startOfDayInTz(now, tz);
  return new Date(todayStart.getTime() - daysAgo * MS_PER_DAY);
};

const DAYS_BEFORE_TODAY = { day: 0, week: 6, month: 29 } as const;

export type AnalyticsPeriod = keyof typeof DAYS_BEFORE_TODAY;

export const startOfPeriodInTz = (period: AnalyticsPeriod, tz: string, now = new Date()): Date =>
  startOfDayAgoInTz(DAYS_BEFORE_TODAY[period], tz, now);

export const countCalendarDays = (from: Date, to: Date, tz: string): number =>
  Math.round((startOfDayInTz(to, tz).getTime() - startOfDayInTz(from, tz).getTime()) / MS_PER_DAY) + 1;

export const dayKeyInTz = (instant: Date, tz: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
