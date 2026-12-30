import type { Kline, MarketEvent } from '@marketmind/types';
import { MARKET_SESSIONS } from '@shared/constants/marketSessions';
import { describe, expect, it, vi } from 'vitest';
import { mergeORBZones, orbColorForSession, ORB_PALETTE_COLORS, renderORB, type ORBZone } from './renderORB';
import type { GenericRendererCtx, GenericRendererInput } from './types';

const makeZone = (overrides: Partial<ORBZone>): ORBZone => ({
  sessionId: 'tse',
  high: 100,
  low: 90,
  mid: 95,
  orbEndTimestamp: 1_000,
  sessionCloseTimestamp: 5_000,
  color: '#3B82F6',
  shortName: 'TSE',
  ...overrides,
});

describe('mergeORBZones', () => {
  it('merges zones with the same price band and overlapping window into one', () => {
    const zones = [
      makeZone({ sessionId: 'tse', shortName: 'TSE', color: '#3B82F6' }),
      makeZone({ sessionId: 'asx', shortName: 'ASX', color: '#EF4444' }),
    ];

    const merged = mergeORBZones(zones);

    expect(merged).toHaveLength(1);
    expect(merged[0]!.names).toEqual(['TSE', 'ASX']);
  });

  it('gives the merged zone a single color (area and label can never disagree)', () => {
    const merged = mergeORBZones([
      makeZone({ sessionId: 'tse', shortName: 'TSE', color: '#3B82F6' }),
      makeZone({ sessionId: 'asx', shortName: 'ASX', color: '#EF4444' }),
    ]);

    // One color drives both the fill and the label in the renderer.
    expect(merged[0]!.color).toBe('#3B82F6');
  });

  it('keeps zones with different price bands separate', () => {
    const merged = mergeORBZones([
      makeZone({ high: 100, low: 90, shortName: 'TSE' }),
      makeZone({ high: 200, low: 180, shortName: 'NYSE' }),
    ]);

    expect(merged).toHaveLength(2);
  });

  it('keeps same-price zones in non-overlapping windows separate', () => {
    const merged = mergeORBZones([
      makeZone({ orbEndTimestamp: 1_000, sessionCloseTimestamp: 2_000, shortName: 'TSE' }),
      makeZone({ orbEndTimestamp: 9_000, sessionCloseTimestamp: 10_000, shortName: 'LATE' }),
    ]);

    expect(merged).toHaveLength(2);
  });

  it('expands the merged window to the union of both sessions', () => {
    const merged = mergeORBZones([
      makeZone({ orbEndTimestamp: 2_000, sessionCloseTimestamp: 6_000 }),
      makeZone({ orbEndTimestamp: 1_000, sessionCloseTimestamp: 5_000, shortName: 'ASX' }),
    ]);

    expect(merged[0]!.orbEndTimestamp).toBe(1_000);
    expect(merged[0]!.sessionCloseTimestamp).toBe(6_000);
  });
});

describe('orbColorForSession', () => {
  it('never returns red or green so ORB cannot be confused with FVG', () => {
    const forbidden = new Set(['#ef4444', '#22c55e', '#16a34a', '#ff0000', '#00ff00']);
    for (const color of ORB_PALETTE_COLORS) {
      expect(forbidden.has(color.toLowerCase())).toBe(false);
    }
  });

  it('is deterministic per session id', () => {
    expect(orbColorForSession('tse')).toBe(orbColorForSession('tse'));
    expect(ORB_PALETTE_COLORS).toContain(orbColorForSession('nyse'));
  });
});

describe('opening range on the chart', () => {
  const MINUTE_MS = 60_000;
  const CANDLE_MS = 5 * MINUTE_MS;
  const OPEN_AT = Date.UTC(2026, 0, 5, 14, 30);
  const [sessionId] = Object.values(MARKET_SESSIONS).map(({ id }) => id);

  const kline = (index: number, high: number, low: number): Kline => ({
    openTime: OPEN_AT + index * CANDLE_MS, closeTime: OPEN_AT + (index + 1) * CANDLE_MS - 1, open: '95', high: String(high), low: String(low), close: '95',
    volume: '1', quoteVolume: '1', trades: 1, takerBuyBaseVolume: '1', takerBuyQuoteVolume: '1',
  });
  const event = (type: 'market_open' | 'market_close', timestamp: number) => ({ id: `${type}-${timestamp}`, type, timestamp, metadata: { sessionId } }) as unknown as MarketEvent;

  const paintedBands = (klines: Kline[], marketEvents: MarketEvent[]) => {
    const fillRect = vi.fn();
    const canvas = new Proxy({ fillRect } as Record<string, unknown>, { get: (target, key: string) => target[key] ?? vi.fn(), set: () => true });
    const manager = {
      getKlines: () => klines,
      getDimensions: () => ({ chartWidth: 1_000, chartHeight: 500 }),
      getContext: () => canvas,
      timestampToX: (timestamp: number) => (timestamp - OPEN_AT) / MINUTE_MS,
      priceToY: (price: number) => 500 - price,
    };
    renderORB(
      { manager, external: { marketEvents } } as unknown as GenericRendererCtx,
      { instance: { params: { orbPeriodMinutes: 15 } }, definition: { params: [] } } as unknown as GenericRendererInput,
    );
    return fillRect.mock.calls.map(([, top, , height]) => ({ high: 500 - top, low: 500 - top - height }));
  };

  const events = [event('market_open', OPEN_AT), event('market_close', OPEN_AT + 60 * MINUTE_MS)];
  const before = [kline(-2, 999, 1), kline(-1, 999, 1)];

  it('uses only the candles inside the opening period', () => {
    const klines = [...before, kline(0, 110, 90), kline(1, 120, 95), kline(2, 105, 80), kline(3, 300, 10)];

    expect(paintedBands(klines, events)).toEqual([{ high: 120, low: 80 }]);
  });

  it('follows a new high of the open candle', () => {
    expect(paintedBands([...before, kline(0, 110, 90)], events)).toEqual([{ high: 110, low: 90 }]);
    expect(paintedBands([...before, kline(0, 130, 90)], events)).toEqual([{ high: 130, low: 90 }]);
  });

  it('draws nothing when the opening candles are not loaded', () => {
    expect(paintedBands([kline(6, 110, 90), kline(7, 110, 90)], events)).toEqual([]);
  });
});
