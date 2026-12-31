import type { MarketEvent } from '@marketmind/types';
import { INDICATOR_COLORS } from '@shared/constants';
import { getSessionById } from '@shared/constants/marketSessions';

export interface SessionWindow {
  sessionId: string;
  openTimestamp: number;
  closeTimestamp: number;
  color: string;
}

const windowsByEvents = new WeakMap<MarketEvent[], SessionWindow[]>();

const sessionIdOf = (event: MarketEvent): string | undefined => event.metadata?.['sessionId'] as string | undefined;

const opensBySessionOf = (events: MarketEvent[]): Map<string, MarketEvent[]> => {
  const opensBySession = new Map<string, MarketEvent[]>();
  for (const event of events) {
    const sessionId = sessionIdOf(event);
    if (!sessionId || event.type !== 'market_open') continue;
    const opens = opensBySession.get(sessionId);
    if (opens) opens.push(event);
    else opensBySession.set(sessionId, [event]);
  }
  return opensBySession;
};

const latestTimestampBefore = (events: MarketEvent[], timestamp: number): number =>
  events.reduce((latest, event) => (event.timestamp < timestamp ? Math.max(latest, event.timestamp) : latest), -Infinity);

const sessionWindowsFrom = (events: MarketEvent[]): SessionWindow[] => {
  const opensBySession = opensBySessionOf(events);
  const windows: SessionWindow[] = [];

  for (const event of events) {
    const sessionId = sessionIdOf(event);
    if (!sessionId || event.type !== 'market_close') continue;

    const session = getSessionById(sessionId);
    const openTimestamp = latestTimestampBefore(opensBySession.get(sessionId) ?? [], event.timestamp);
    if (!session || openTimestamp === -Infinity) continue;

    windows.push({
      sessionId,
      openTimestamp,
      closeTimestamp: event.timestamp,
      color: session.color ?? INDICATOR_COLORS.SESSION_BOUNDARY_DEFAULT,
    });
  }

  return windows;
};

export const buildSessionWindows = (events: MarketEvent[]): SessionWindow[] => {
  const known = windowsByEvents.get(events);
  if (known) return known;
  const windows = sessionWindowsFrom(events);
  windowsByEvents.set(events, windows);
  return windows;
};
