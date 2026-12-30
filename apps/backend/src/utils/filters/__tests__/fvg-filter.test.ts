import type { Kline } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { checkFvgCondition } from '../fvg-filter';

const PROXIMITY_PERCENT = 0.5;

const candle = ([open, high, low, close]: [number, number, number, number], index: number): Kline => ({
  openTime: index * 60_000,
  closeTime: (index + 1) * 60_000 - 1,
  open: String(open), high: String(high), low: String(low), close: String(close),
  volume: '1', quoteVolume: '1', trades: 1, takerBuyBaseVolume: '0', takerBuyQuoteVolume: '0',
});

const GAP_UP_FROM_101_TO_105: [number, number, number, number][] = [
  [100, 101, 99, 100], [101, 106, 101, 106], [106, 108, 105, 107],
];

const withCandles = (...next: [number, number, number, number][]): Kline[] => [...GAP_UP_FROM_101_TO_105, ...next].map(candle);

describe('checkFvgCondition', () => {
  it('lets a long in when the price comes back to an open gap', () => {
    const klines = withCandles([107, 112, 106, 111], [111, 111, 104, 104.5]);
    expect(checkFvgCondition(klines, 'LONG', PROXIMITY_PERCENT).isAllowed).toBe(true);
  });

  it('blocks a long far above every open gap', () => {
    const klines = withCandles([107, 119, 106, 118], [118, 120, 107, 120], [120, 125, 118, 124]);
    expect(checkFvgCondition(klines, 'LONG', PROXIMITY_PERCENT)).toEqual({ isAllowed: false, reason: 'Price is far from every open bullish gap' });
  });

  it('blocks a short when only gaps up are open', () => {
    const klines = withCandles([107, 112, 106, 111], [111, 111, 104, 104.5]);
    expect(checkFvgCondition(klines, 'SHORT', PROXIMITY_PERCENT)).toEqual({ isAllowed: false, reason: 'No open bearish gap' });
  });

  it('blocks when there are too few candles to have a gap', () => {
    expect(checkFvgCondition(withCandles().slice(1), 'LONG', PROXIMITY_PERCENT).reason).toContain('No data');
  });
});
