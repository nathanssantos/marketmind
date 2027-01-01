import { TIME_MS } from '@marketmind/types';
import { getEnabledSessions } from '@shared/constants/marketSessions';
import { describe, expect, it } from 'vitest';
import { listMarketSessionEvents } from './marketSessionEvents';

const YEAR_START = Date.UTC(2026, 0, 1);
const YEAR_END = Date.UTC(2027, 0, 1) - 1;

describe('listMarketSessionEvents', () => {
  it('opens New York at 9:30 local time in winter and in summer', () => {
    const openingsOf = (day: number): number[] =>
      listMarketSessionEvents(day, day + TIME_MS.DAY)
        .filter(({ type, sessionId }) => type === 'market_open' && sessionId === 'nyse')
        .map(({ timestamp }) => timestamp);

    expect(openingsOf(Date.UTC(2026, 0, 14))).toEqual([Date.UTC(2026, 0, 14, 14, 30)]);
    expect(openingsOf(Date.UTC(2026, 6, 15))).toEqual([Date.UTC(2026, 6, 15, 13, 30)]);
  });

  it('gives each session one opening a day through the whole year', () => {
    const events = listMarketSessionEvents(YEAR_START, YEAR_END);
    const openings = events.filter(({ type }) => type === 'market_open');
    const moments = new Set(openings.map(({ sessionId, timestamp }) => `${sessionId} ${timestamp}`));

    expect(moments.size).toBe(openings.length);
    expect(openings).toHaveLength(getEnabledSessions().length * 365);
  });

  it('lists the events in order of time', () => {
    const timestamps = listMarketSessionEvents(YEAR_START, YEAR_START + 7 * TIME_MS.DAY).map(({ timestamp }) => timestamp);
    expect(timestamps).toEqual(timestamps.toSorted((a, b) => a - b));
  });
});
