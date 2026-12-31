import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { candlesOf, line } from '../../../__tests__/helpers/candles';
import { storedRow } from '../../../__tests__/helpers/stored-row';
import { INTERVAL_MS } from '../../../constants';
import { tradeExecutions, type TradeExecution } from '../../../db/schema';
import { computeTrailingCandidate, type TrailingReading } from '../trailing-stop-candidate';
import { DEFAULT_TRAILING_STOP_CONFIG } from '../trailing-stop-config';

const HOUR_MS = INTERVAL_MS['1h'];
const NOW = Date.UTC(2025, 0, 15, 12, 30);
const FIRST_OPEN_TIME = Date.UTC(2025, 0, 14, 7);
const CONFIG = { ...DEFAULT_TRAILING_STOP_CONFIG, trailingDistancePercent: 0.3, activationPercentLong: 0.5, activationPercentShort: 0.5 };
const CANDLES = candlesOf(line({ count: 30, from: 100, step: 0.1 }), { interval: '1h', firstOpenTime: FIRST_OPEN_TIME });

const LONG: Partial<TradeExecution> = { side: 'LONG', entryPrice: '100', takeProfit: '110', stopLoss: '95', openedAt: new Date(FIRST_OPEN_TIME - HOUR_MS) };
const TRAILING_LONG: Partial<TradeExecution> = { ...LONG, trailingActivatedAt: new Date(NOW - HOUR_MS) };
const TRAILING_SHORT: Partial<TradeExecution> = { ...TRAILING_LONG, side: 'SHORT', takeProfit: '90', stopLoss: '105' };

const candidateAt = (trade: Partial<TradeExecution>, currentPrice: number, reading: Partial<TrailingReading> = {}) =>
  computeTrailingCandidate(
    storedRow(tradeExecutions, { id: 'exec-1', symbol: 'BTCUSDT', ...trade }),
    { currentPrice, swingPoints: [], klines: CANDLES, atr: undefined, ...reading },
    CONFIG,
    null,
  );

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('computeTrailingCandidate', () => {
  it('marks the first activation and trails at the configured share of the best gain', () => {
    expect(candidateAt(LONG, 115)).toEqual({
      executionId: 'exec-1', isFirstActivation: true, oldStopLoss: 95, newStopLoss: expect.closeTo(110.5), currentExtremePrice: 115, reason: 'progressive_trail',
    });
  });

  it('does not mark a first activation when the trailing was already on', () => {
    expect(candidateAt(TRAILING_LONG, 115)?.isFirstActivation).toBe(false);
  });

  it('gives a first stop to a trade that has none', () => {
    expect(candidateAt({ ...LONG, stopLoss: null }, 115)).toMatchObject({ oldStopLoss: null, newStopLoss: expect.closeTo(110.5) });
  });

  it.each([
    ['LONG', 'the stored high', TRAILING_LONG, 112, 115],
    ['LONG', 'the current price above the stored high', TRAILING_LONG, 118, 118],
    ['SHORT', 'the stored low', TRAILING_SHORT, 89, 85],
    ['SHORT', 'the current price below the stored low', TRAILING_SHORT, 82, 82],
  ])('trails a %s from %s', (_side, _extreme, trade, currentPrice, extreme) => {
    const stored = { highestPriceSinceTrailingActivation: '115', lowestPriceSinceTrailingActivation: '85' };

    expect(candidateAt({ ...trade, ...stored }, currentPrice)?.currentExtremePrice).toBe(extreme);
  });

  it('follows only the swings formed after the entry candle', () => {
    const openedAt = new Date(FIRST_OPEN_TIME + HOUR_MS / 2);
    const swingAt = (price: number, timestamp: number) => ({ price, timestamp, type: 'low' as const });
    const swingPoints = [swingAt(114, FIRST_OPEN_TIME), swingAt(112, FIRST_OPEN_TIME + HOUR_MS)];

    expect(candidateAt({ ...LONG, openedAt }, 115, { swingPoints })).toMatchObject({ reason: 'swing_trail', newStopLoss: expect.closeTo(112 - 112 * 0.002) });
  });

  it.each([
    ['opened after the last candle', { ...LONG, openedAt: new Date(NOW + HOUR_MS) }, 115],
    ['still in its entry candle', { ...LONG, openedAt: new Date(NOW - HOUR_MS / 4) }, 115],
    ['opened as the candle before the current one closed', { ...LONG, openedAt: new Date(NOW - HOUR_MS / 2 - 1) }, 115],
    ['short of the activation', LONG, 101],
    ['whose stop is already tighter', { ...LONG, stopLoss: '112' }, 115],
  ])('gives no stop to a trade %s', (_trade, trade, currentPrice) => {
    expect(candidateAt(trade, currentPrice)).toBeNull();
  });
});
