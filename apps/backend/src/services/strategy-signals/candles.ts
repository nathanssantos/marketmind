import { alignToIntervalStart, getNextOpenTime, INTERVAL_MS, type Kline, type TimeInterval } from '@marketmind/types';
import { candleSeriesId, type CandleSeriesKey } from '../klines/candle-series-key';
import { fetchCandlesBetween, readNewestStoredCandles } from '../klines/candle-source';
import { prefetchKlines } from '../klines/kline-prefetch';
import { historyCandlesOf } from './constants';

export interface CandleSeries extends CandleSeriesKey {
  interval: TimeInterval;
}

export interface LoadedCandles {
  closed: Kline[];
  forming: Kline | undefined;
}

const historyRequested = new Set<string>();

const readHistory = async ({ symbol, interval, marketType }: CandleSeries): Promise<Kline[]> => {
  const targetCount = historyCandlesOf(interval);
  const series = { symbol, interval, marketType };
  const stored = await readNewestStoredCandles(series, targetCount);
  const key = candleSeriesId(series);
  if (stored.length >= targetCount || historyRequested.has(key)) return stored;

  const { success } = await prefetchKlines({
    symbol,
    interval,
    marketType,
    targetCount,
    silent: true,
  });
  if (success) historyRequested.add(key);
  return readNewestStoredCandles(series, targetCount);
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
  const { interval } = series;
  const formingOpenTime = alignToIntervalStart(now, interval);
  const history = (await readHistory(series)).filter(({ openTime }) => openTime < formingOpenTime);
  const lastStored = history.at(-1);
  if (!lastStored) return { closed: [], forming: undefined };

  const oldestUsefulOpenTime = formingOpenTime - historyCandlesOf(interval) * INTERVAL_MS[interval];
  const recent = await fetchCandlesBetween(series, {
    from: Math.max(getNextOpenTime(lastStored.openTime, interval), oldestUsefulOpenTime),
    to: now,
  });
  const recentlyClosed = recent.filter(({ openTime }) => openTime < formingOpenTime);

  return {
    closed: lastUnbrokenRun([...history, ...recentlyClosed], interval),
    forming: recent.find(({ openTime }) => openTime === formingOpenTime),
  };
};
