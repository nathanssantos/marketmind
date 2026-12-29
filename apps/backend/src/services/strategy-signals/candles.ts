import type { SignalCandle } from '@marketmind/trading-core';
import { INTERVAL_MS, type Kline } from '@marketmind/types';
import { candleSeriesId, type CandleSeriesKey } from '../candle-series-key';
import { fetchCandlesBetween, readNewestStoredCandles } from '../candle-source';
import { prefetchKlines } from '../kline-prefetch';
import { historyCandlesOf, type SignalInterval } from './constants';

export interface CandleSeries extends CandleSeriesKey {
  interval: SignalInterval;
}

export interface LoadedCandles {
  closed: Kline[];
  forming: Kline | undefined;
}

const historyRequested = new Set<string>();

export const toSignalCandle = ({ openTime, open, high, low, close }: Kline): SignalCandle => ({
  openTime,
  open: Number(open),
  high: Number(high),
  low: Number(low),
  close: Number(close),
});

export const formingOpenTimeAt = (interval: SignalInterval, now: number): number =>
  Math.floor(now / INTERVAL_MS[interval]) * INTERVAL_MS[interval];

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

const lastUnbrokenRun = (candles: Kline[], candleMs: number): Kline[] => {
  let start = 0;
  candles.forEach((candle, index) => {
    const previous = candles[index - 1];
    if (previous && candle.openTime - previous.openTime !== candleMs) start = index;
  });
  return candles.slice(start);
};

export const loadSignalCandles = async (series: CandleSeries, now: number): Promise<LoadedCandles> => {
  const { interval } = series;
  const candleMs = INTERVAL_MS[interval];
  const formingOpenTime = formingOpenTimeAt(interval, now);
  const history = (await readHistory(series)).filter(({ openTime }) => openTime < formingOpenTime);
  const lastStored = history.at(-1);
  if (!lastStored) return { closed: [], forming: undefined };

  const recent = await fetchCandlesBetween(series, { from: lastStored.openTime + candleMs, to: now });
  const recentlyClosed = recent.filter(({ openTime }) => openTime < formingOpenTime);

  return {
    closed: lastUnbrokenRun([...history, ...recentlyClosed], candleMs),
    forming: recent.find(({ openTime }) => openTime === formingOpenTime),
  };
};
