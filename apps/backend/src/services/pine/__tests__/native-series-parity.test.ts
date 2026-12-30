import { PINE_SERIES_IDS, computePineSeries, type PineSeriesId, type PineSeriesParams } from '@marketmind/trading-core';
import type { Kline } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { PineIndicatorService } from '../PineIndicatorService';

type SingleId = Parameters<PineIndicatorService['compute']>[0];
type MultiId = Parameters<PineIndicatorService['computeMulti']>[0];

const RELATIVE_TOLERANCE = 1e-9;
const QUARTER_HOUR_MS = 15 * 60 * 1000;
const FLAT_CANDLE_EVERY = 37;
const MULTI_IDS = new Set<PineSeriesId>(['bb', 'macd', 'stoch', 'kc', 'supertrend', 'dmi']);

const PARAMS_BY_ID: Partial<Record<PineSeriesId, PineSeriesParams[]>> = {
  ema: [{}, { period: 9 }, { period: 200 }],
  macd: [{}, { fastPeriod: 5, slowPeriod: 35, signalPeriod: 5 }],
  stoch: [{}, { period: 5, smoothK: 1, smoothD: 4 }],
  bb: [{}, { period: 10, stdDev: 1.5 }],
  tsi: [{}, { shortPeriod: 7, longPeriod: 30 }],
  sar: [{}, { start: 0.01, increment: 0.03, max: 0.3 }],
  supertrend: [{}, { period: 7, multiplier: 1.5 }],
  vwap: [{}],
  obv: [{}],
};
const DEFAULT_PARAMS: PineSeriesParams[] = [{}, { period: 9 }, { period: 21 }];

const seededRandom = (seed: number) => {
  let state = seed;
  return (): number => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
};

const candles = (count: number, seed: number): Kline[] => {
  const random = seededRandom(seed);
  const firstOpenTime = Date.UTC(2026, 0, 1, 3);
  let price = 80_000;
  return Array.from({ length: count }, (_, index) => {
    const open = price;
    const close = index % FLAT_CANDLE_EVERY === 0 ? open : open * (1 + (random() - 0.5) * 0.01);
    price = close;
    const openTime = firstOpenTime + index * QUARTER_HOUR_MS;
    return {
      openTime,
      closeTime: openTime + QUARTER_HOUR_MS - 1,
      open: open.toFixed(2),
      high: (Math.max(open, close) * (1 + random() * 0.003)).toFixed(2),
      low: (Math.min(open, close) * (1 - random() * 0.003)).toFixed(2),
      close: close.toFixed(2),
      volume: (100 + random() * 900).toFixed(3),
      quoteVolume: '1',
      trades: 1,
      takerBuyBaseVolume: '1',
      takerBuyQuoteVolume: '1',
    };
  });
};

const service = new PineIndicatorService();

const pineSeries = async (id: PineSeriesId, klines: Kline[], params: PineSeriesParams): Promise<Record<string, (number | null)[]>> =>
  MULTI_IDS.has(id)
    ? service.computeMulti(id as MultiId, klines, params)
    : { value: await service.compute(id as SingleId, klines, params) };

const differencesBetween = (native: (number | null)[], pine: (number | null)[]): string[] =>
  pine.flatMap((expected, index) => {
    const actual = native[index] ?? null;
    if (expected === null || actual === null) return expected === actual ? [] : [`${index}: ${actual} instead of ${expected}`];
    const isClose = Math.abs(actual - expected) <= RELATIVE_TOLERANCE * Math.max(1, Math.abs(expected));
    return isClose ? [] : [`${index}: ${actual} instead of ${expected}`];
  });

describe('native indicator series', () => {
  const CASES = PINE_SERIES_IDS.flatMap((id) => (PARAMS_BY_ID[id] ?? DEFAULT_PARAMS).map((params) => ({ id, params })));

  it.each(CASES)('gives the same $id as the Pine engine with $params', async ({ id, params }) => {
    for (const klines of [candles(600, 7), candles(60, 11), candles(12, 13), candles(1, 17)]) {
      const expected = await pineSeries(id, klines, params);
      const actual = computePineSeries(id, klines, params);
      for (const [output, series] of Object.entries(expected)) {
        expect(actual[output]).toHaveLength(klines.length);
        expect(differencesBetween(actual[output]!, series)).toEqual([]);
      }
    }
  });

  it('answers an empty series for no candles', () => {
    expect(computePineSeries('stoch', [])).toEqual({ k: [], d: [] });
  });
});
