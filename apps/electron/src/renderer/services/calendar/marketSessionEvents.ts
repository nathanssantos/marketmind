import { TIME_MS, type MarketEvent, type MarketSession } from '@marketmind/types';
import { getEnabledSessions } from '@shared/constants/marketSessions';
import { toDateKey } from './dateKey';

const timezoneOffsetCache = new Map<string, number>();

const getTimezoneOffset = (timezone: string, date: Date): number => {
  const cacheKey = `${timezone}-${toDateKey(date)}`;
  const cached = timezoneOffsetCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const utcDate = new Date(date.toLocaleString('en-US', { timeZone: 'UTC' }));
  const zonedDate = new Date(date.toLocaleString('en-US', { timeZone: timezone }));
  const offset = utcDate.getTime() - zonedDate.getTime();

  timezoneOffsetCache.set(cacheKey, offset);
  return offset;
};

const timestampInTimezone = (date: Date, time: MarketSession['openTime'], timezone: string): number => {
  const localDate = new Date(date);
  localDate.setHours(time.hour, time.minute, 0, 0);

  const localOffsetMs = localDate.getTimezoneOffset() * TIME_MS.MINUTE;
  return localDate.getTime() + getTimezoneOffset(timezone, localDate) - localOffsetMs;
};

const localDaysAround = (startTime: number, endTime: number): Date[] => {
  const days: Date[] = [];
  const day = new Date(startTime - TIME_MS.DAY);
  day.setHours(0, 0, 0, 0);
  while (day.getTime() <= endTime + TIME_MS.DAY) {
    days.push(new Date(day));
    day.setDate(day.getDate() + 1);
  }
  return days;
};

const SESSION_BOUNDARIES = [
  { type: 'market_open', timeOf: (session: MarketSession) => session.openTime },
  { type: 'market_close', timeOf: (session: MarketSession) => session.closeTime },
] as const;

const sessionEventsOfDay = (session: MarketSession, day: Date): MarketEvent[] =>
  SESSION_BOUNDARIES.map(({ type, timeOf }) => ({
    type,
    timestamp: timestampInTimezone(day, timeOf(session), session.timezone),
    flag: session.flag,
    sessionId: session.id,
  }));

export const listMarketSessionEvents = (startTime: number, endTime: number): MarketEvent[] => {
  const days = localDaysAround(startTime, endTime);
  return getEnabledSessions()
    .flatMap((session) =>
      days
        .filter((day) => session.tradingDays.includes(day.getDay()))
        .flatMap((day) => sessionEventsOfDay(session, day)))
    .filter(({ timestamp }) => timestamp >= startTime && timestamp <= endTime)
    .toSorted((a, b) => a.timestamp - b.timestamp);
};
