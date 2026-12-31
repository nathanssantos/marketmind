import type { Kline, ScreenerConfig, ScreenerFilterCondition } from '@marketmind/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { storedKlines, getAllMarkPrices } = vi.hoisted(() => ({ storedKlines: vi.fn(), getAllMarkPrices: vi.fn() }));

vi.mock('../../../db/client', () => {
  const query = { from: () => query, where: () => query, orderBy: () => query, limit: storedKlines };
  return { db: { select: () => query } };
});
vi.mock('../../../utils/kline-mapper', () => ({ mapDbKlinesReversed: (rows: Kline[]) => rows }));
vi.mock('../../market-data/market-cap-data', () => ({
  getMarketCapDataService: () => ({
    getTopCoinsByMarketCap: () => Promise.resolve(['AAAUSDT', 'BBBUSDT'].map((binanceSymbol) => ({ binanceSymbol, name: binanceSymbol, marketCapRank: 1 }))),
  }),
}));
vi.mock('../../binance/binance-exchange-info', () => ({ get24hrTickerData: () => Promise.resolve(new Map()) }));
vi.mock('../../binance/binance-historical', () => ({ smartBackfillKlines: vi.fn() }));
vi.mock('../../binance/binance-futures-data', () => ({ getBinanceFuturesDataService: () => ({ getAllMarkPrices }) }));
vi.mock('../../klines/ib-historical', () => ({ smartBackfillIBKlines: vi.fn() }));

import { ScreenerService } from '../screener-service';

const HOUR_MS = 3_600_000;

const candlesClosingAt = (closes: number[]): Kline[] =>
  closes.map((close, index) => ({
    openTime: index * HOUR_MS,
    closeTime: (index + 1) * HOUR_MS - 1,
    open: String(close),
    high: String(close + 1),
    low: String(close - 1),
    close: String(close),
    volume: '10',
    quoteVolume: '1000',
    trades: 1,
    takerBuyBaseVolume: '5',
    takerBuyQuoteVolume: '500',
  }));

const rising = Array.from({ length: 80 }, (_, index) => 100 + index);
const falling = [...rising].reverse();
const turningUp = [...falling, ...Array.from({ length: 9 }, (_, index) => 105 + index * 8)];

const scan = async (filters: Omit<ScreenerFilterCondition, 'id'>[], config: Partial<ScreenerConfig> = {}) =>
  new ScreenerService().runScreener({
    assetClass: 'CRYPTO',
    marketType: 'FUTURES',
    interval: '1h',
    filters: filters.map((filter, index) => ({ id: `filter-${index}`, ...filter })),
    ...config,
  });

describe('screener filters', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storedKlines.mockResolvedValue(candlesClosingAt(rising));
    getAllMarkPrices.mockResolvedValue([
      { symbol: 'AAAUSDT', lastFundingRate: 0.05 },
      { symbol: 'BBBUSDT', lastFundingRate: -0.02 },
    ]);
  });

  describe('comparing an indicator with itself at another period', () => {
    const shortEma = { indicator: 'EMA', indicatorParams: { period: 9 }, compareIndicator: 'EMA', compareIndicatorParams: { period: 21 } } as const;

    it('finds the short average above the long one only while the price rises', async () => {
      expect((await scan([{ ...shortEma, operator: 'ABOVE' }])).totalMatched).toBe(2);
      storedKlines.mockResolvedValue(candlesClosingAt(falling));
      expect((await scan([{ ...shortEma, operator: 'ABOVE' }])).totalMatched).toBe(0);
      expect((await scan([{ ...shortEma, operator: 'BELOW' }])).totalMatched).toBe(2);
    });

    it('finds the candle where the short average crosses the long one', async () => {
      const matches = [];
      for (let length = falling.length; length <= turningUp.length; length++) {
        storedKlines.mockResolvedValue(candlesClosingAt(turningUp.slice(0, length)));
        matches.push((await scan([{ ...shortEma, operator: 'CROSSES_ABOVE' }])).totalMatched);
      }
      expect(matches[0]).toBe(0);
      expect(matches.at(-1)).toBe(0);
      expect(matches).toContain(2);
    });
  });

  it('compares each filter with the previous value of its own period', async () => {
    storedKlines.mockResolvedValue(candlesClosingAt([...falling, 101]));
    const { totalMatched } = await scan([
      { indicator: 'EMA', indicatorParams: { period: 1 }, operator: 'INCREASING' },
      { indicator: 'EMA', indicatorParams: { period: 50 }, operator: 'DECREASING' },
    ]);
    expect(totalMatched).toBe(0);

    storedKlines.mockResolvedValue(candlesClosingAt([...falling, 101, 110, 120]));
    const { results } = await scan([
      { indicator: 'EMA', indicatorParams: { period: 1 }, operator: 'INCREASING' },
      { indicator: 'EMA', indicatorParams: { period: 50 }, operator: 'DECREASING' },
    ]);
    expect(results).toHaveLength(2);
  });

  it('answers the columns of the table by indicator name whatever the period of the filter', async () => {
    const { results } = await scan([{ indicator: 'RSI', indicatorParams: { period: 7 }, operator: 'ABOVE', value: 50 }]);
    expect(Object.keys(results[0]?.indicators ?? {}).sort()).toEqual(['ADX', 'ATR_PERCENT', 'RSI', 'VOLUME_RATIO']);
    expect(results[0]?.indicators['RSI']).toBeGreaterThan(50);
  });

  describe('funding rate', () => {
    const positiveFunding = { indicator: 'FUNDING_RATE', operator: 'ABOVE', value: 0 } as const;

    it('reads the rate of every future in one request when a filter asks for it', async () => {
      const { results } = await scan([positiveFunding]);
      expect(results.map(({ symbol }) => symbol)).toEqual(['AAAUSDT']);
      expect(getAllMarkPrices).toHaveBeenCalledTimes(1);
    });

    it('is not read when no filter asks for it or outside futures', async () => {
      await scan([{ indicator: 'RSI', operator: 'ABOVE', value: 50 }]);
      expect((await scan([positiveFunding], { marketType: 'SPOT' })).results).toEqual([]);
      expect(getAllMarkPrices).not.toHaveBeenCalled();
    });
  });
});
