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

const daysBetween = (startTime: number, endTime: number): Date[] => {
  const firstDay = new Date(startTime);
  firstDay.setHours(0, 0, 0, 0);
  const dayAfterLast = new Date(endTime);
  dayAfterLast.setDate(dayAfterLast.getDate() + 1);
  dayAfterLast.setHours(0, 0, 0, 0);

  const totalDays = Math.ceil((dayAfterLast.getTime() - firstDay.getTime()) / TIME_MS.DAY);
  return Array.from({ length: totalDays }, (_, index) => new Date(firstDay.getTime() + index * TIME_MS.DAY));
};

const SESSION_BOUNDARIES = [
  { key: 'open', type: 'market_open', title: 'Open', description: 'market opens', timeOf: (session: MarketSession) => session.openTime },
  { key: 'close', type: 'market_close', title: 'Close', description: 'market closes', timeOf: (session: MarketSession) => session.closeTime },
] as const;

const sessionEventsOfDay = (session: MarketSession, day: Date): MarketEvent[] =>
  SESSION_BOUNDARIES.map(({ key, type, title, description, timeOf }) => ({
    id: `${session.id}-${key}-${toDateKey(day)}`,
    type,
    timestamp: timestampInTimezone(day, timeOf(session), session.timezone),
    title: `${session.shortName} ${title}`,
    description: `${session.name} ${description}`,
    icon: session.icon,
    priority: 'medium',
    source: 'static-market-sessions',
    metadata: { sessionId: session.id, country: session.country, timezone: session.timezone },
  }));

export const listMarketSessionEvents = (startTime: number, endTime: number): MarketEvent[] => {
  const days = daysBetween(startTime, endTime);
  return getEnabledSessions()
    .flatMap((session) =>
      days
        .filter((day) => session.tradingDays.includes(day.getDay()))
        .flatMap((day) => sessionEventsOfDay(session, day)))
    .filter(({ timestamp }) => timestamp >= startTime && timestamp <= endTime);
};
