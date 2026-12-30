import type { SignalCandle } from '@marketmind/trading-core';
import { alignToIntervalStart, getNextOpenTime, INTERVAL_MS, type Kline, type MarketType, type TimeInterval } from '@marketmind/types';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db';
import { klines } from '../../db/schema';
import { mapDbKlinesReversed } from '../../utils/kline-mapper';
import { fetchFuturesKlinesFromAPI, fetchHistoricalKlinesFromAPI } from '../binance-historical';
import { prefetchKlines } from '../kline-prefetch';
import { historyCandlesOf } from './constants';

export interface CandleSeries {
  symbol: string;
  interval: TimeInterval;
  marketType: MarketType;
}

export interface LoadedCandles {
  closed: Kline[];
  forming: Kline | undefined;
}

const fetchKlinesOf: Record<MarketType, typeof fetchFuturesKlinesFromAPI> = {
  FUTURES: fetchFuturesKlinesFromAPI,
  SPOT: fetchHistoricalKlinesFromAPI,
};

const historyRequested = new Set<string>();

export const toSignalCandle = ({ openTime, open, high, low, close }: Kline): SignalCandle => ({
  openTime,
  open: Number(open),
  high: Number(high),
  low: Number(low),
  close: Number(close),
});

export const seriesKeyOf = ({ symbol, interval, marketType }: CandleSeries): string =>
  `${marketType}:${symbol}:${interval}`;

const readStoredCandles = async ({ symbol, interval, marketType }: CandleSeries): Promise<Kline[]> =>
  mapDbKlinesReversed(
    await db.query.klines.findMany({
      where: and(
        eq(klines.symbol, symbol),
        eq(klines.interval, interval),
        eq(klines.marketType, marketType),
      ),
      orderBy: [desc(klines.openTime)],
      limit: historyCandlesOf(interval),
    }),
  );

const readHistory = async ({ symbol, interval, marketType }: CandleSeries): Promise<Kline[]> => {
  const targetCount = historyCandlesOf(interval);
  const series = { symbol, interval, marketType };
  const stored = await readStoredCandles(series);
  const key = seriesKeyOf(series);
  if (stored.length >= targetCount || historyRequested.has(key)) return stored;

  const { success } = await prefetchKlines({
    symbol,
    interval,
    marketType,
    targetCount,
    silent: true,
  });
  if (success) historyRequested.add(key);
  return readStoredCandles(series);
};

const lastUnbrokenRun = (candles: Kline[], interval: TimeInterval): Kline[] => {
  let start = 0;
  candles.forEach((candle, index) => {
    const previous = candles[index - 1];
    if (previous && candle.openTime !== getNextOpenTime(previous.openTime, interval)) start = index;
  });
  return candles.slice(start);
};

export const loadSignalCandles = async (series: CandleSeries, now: number): Promise<LoadedCandles> => {
  const { symbol, interval, marketType } = series;
  const formingOpenTime = alignToIntervalStart(now, interval);
  const history = (await readHistory(series)).filter(({ openTime }) => openTime < formingOpenTime);
  const lastStored = history.at(-1);
  if (!lastStored) return { closed: [], forming: undefined };

  const oldestUsefulOpenTime = formingOpenTime - historyCandlesOf(interval) * INTERVAL_MS[interval];
  const recent = await fetchKlinesOf[marketType](
    symbol,
    interval,
    new Date(Math.max(getNextOpenTime(lastStored.openTime, interval), oldestUsefulOpenTime)),
    new Date(now),
  );
  const recentlyClosed = recent.filter(({ openTime }) => openTime < formingOpenTime);

  return {
    closed: lastUnbrokenRun([...history, ...recentlyClosed], interval),
    forming: recent.find(({ openTime }) => openTime === formingOpenTime),
  };
};
