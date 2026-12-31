import { TIME_MS, type Kline } from '@marketmind/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CandleSeriesKey } from '../klines/candle-series-key';

const { findMany, fetchCandles, binanceNow } = vi.hoisted(() => ({ findMany: vi.fn(), fetchCandles: vi.fn(), binanceNow: vi.fn() }));

vi.mock('../../db', () => ({ db: { query: { klines: { findMany } } } }));
vi.mock('../binance/binance-historical', () => ({ fetchFuturesKlinesFromAPI: fetchCandles, fetchHistoricalKlinesFromAPI: fetchCandles }));
vi.mock('../binance/binance-time-sync', () => ({ binanceNow }));
vi.mock('../custom-symbols/custom-symbol-service', () => ({ getCustomSymbolService: () => null }));

import { readClosedCandles } from '../klines/candle-source';
import { newestClosedOpenTimeOf } from '../klines/newest-closed-candle';

const FIRST_OPEN_TIME = Date.UTC(2026, 0, 1);
const SERIES: CandleSeriesKey = { symbol: 'BTCUSDT', interval: '1h', marketType: 'FUTURES' };
const NEWEST = 9;

const openTimeOf = (index: number): number => FIRST_OPEN_TIME + index * TIME_MS.HOUR;
const candleAt = (index: number): Kline => ({ openTime: openTimeOf(index), closeTime: openTimeOf(index + 1) - 1, close: String(index) }) as Kline;
const store = (indexes: number[]): void => {
  const rows = indexes.map((index) => ({ ...candleAt(index), openTime: new Date(openTimeOf(index)), closeTime: new Date(openTimeOf(index + 1) - 1) }));
  findMany.mockResolvedValue(rows.reverse());
};
const read = async (): Promise<number[]> =>
  (await readClosedCandles(SERIES, { limit: 100, lastOpenTime: openTimeOf(NEWEST) })).map(({ openTime }) => (openTime - FIRST_OPEN_TIME) / TIME_MS.HOUR);

describe('the closed candles a strategy reads', () => {
  beforeEach(() => {
    fetchCandles.mockReset().mockResolvedValue([]);
  });
  afterEach(() => vi.clearAllMocks());

  it('come from storage alone when none is missing', async () => {
    store([6, 7, 8, 9]);

    expect(await read()).toEqual([6, 7, 8, 9]);
    expect(fetchCandles).not.toHaveBeenCalled();
  });

  it('are completed from the exchange when there is a hole before the newest one', async () => {
    store([1, 2, 8, 9]);
    fetchCandles.mockResolvedValue([3, 4, 5, 6, 7, 8, 9].map(candleAt));

    expect(await read()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(fetchCandles).toHaveBeenCalledExactlyOnceWith('BTCUSDT', '1h', new Date(openTimeOf(3)), new Date(openTimeOf(NEWEST + 1)));
  });

  it('start after the last hole when the exchange does not answer', async () => {
    store([1, 2, 4, 5, 8, 9]);
    fetchCandles.mockRejectedValue(new Error('no answer'));

    expect(await read()).toEqual([8, 9]);
  });

  it('keep a hole the exchange has too', async () => {
    store([1, 2, 8, 9]);

    expect(await read()).toEqual([1, 2, 8, 9]);
  });

  it.each([
    ['a second before the close', openTimeOf(5) - 1_000, 3],
    ['right after the close', openTimeOf(5), 4],
  ])('are counted by the clock of the exchange %s', (_, now, newest) => {
    binanceNow.mockReturnValue(now);

    expect(newestClosedOpenTimeOf('1h')).toBe(openTimeOf(newest));
  });
});
