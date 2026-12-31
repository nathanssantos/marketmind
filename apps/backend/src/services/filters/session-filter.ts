import type { SessionFilterResult } from '@marketmind/types';

const DEFAULT_SESSION_START_UTC = 13;
const DEFAULT_SESSION_END_UTC = 16;
const HOURS_PER_DAY = 24;

export type { SessionFilterResult };

const hourOfDay = (hour: number): number => ((hour % HOURS_PER_DAY) + HOURS_PER_DAY) % HOURS_PER_DAY;

export const checkSessionCondition = (
  timestamp: number,
  startUtc: number = DEFAULT_SESSION_START_UTC,
  endUtc: number = DEFAULT_SESSION_END_UTC,
): SessionFilterResult => {
  const currentHourUtc = new Date(timestamp).getUTCHours();
  const start = hourOfDay(startUtc);
  const end = hourOfDay(endUtc);
  const hasStarted = currentHourUtc >= start;
  const hasNotEnded = currentHourUtc < end;
  const isInSession = start <= end ? hasStarted && hasNotEnded : hasStarted || hasNotEnded;

  return {
    isAllowed: isInSession,
    currentHourUtc,
    isInSession,
    reason: `Trade ${isInSession ? 'allowed' : 'blocked'}: current hour ${currentHourUtc}:00 UTC ${isInSession ? 'within' : 'outside'} session window (${start}:00-${end}:00 UTC)`,
  };
};
