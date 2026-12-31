import type { BacktestConfig, TimeInterval, Kline, MarketType } from '@marketmind/types';
import { BACKTEST_ENGINE } from '../../constants';
import type { PineStrategy } from '../pine/types';
import { getIntervalMs } from '../../utils/interval-ms';
import { fetchKlinesFromDbWithBackfill } from './kline-fetcher';

export interface BacktestSeries {
  symbol: string;
  interval: string;
  marketType: MarketType;
  period: Pick<BacktestConfig, 'startDate' | 'endDate' | 'exchange'>;
}

export type CandlesByTimeframe = Map<string, Kline[]>;

export const warmupStartOf = ({ interval, period }: BacktestSeries): Date =>
  new Date(new Date(period.startDate).getTime() - BACKTEST_ENGINE.EMA200_WARMUP_BARS * getIntervalMs(interval));

export const loadCandles = (series: BacktestSeries, timeframe = series.interval): Promise<Kline[]> => {
  const { symbol, marketType, period } = series;
  return fetchKlinesFromDbWithBackfill(
    symbol,
    timeframe as TimeInterval,
    marketType,
    warmupStartOf(series),
    new Date(period.endDate),
    period.exchange,
  );
};

export const loadRequiredTimeframes = async (
  strategies: PineStrategy[],
  series: BacktestSeries,
  loaded: CandlesByTimeframe = new Map(),
): Promise<Record<string, Kline[]> | undefined> => {
  const timeframes = new Set(strategies.flatMap(({ metadata }) => metadata.requiresTimeframes));
  if (timeframes.size === 0) return undefined;

  const candles: Record<string, Kline[]> = {};
  for (const timeframe of timeframes) {
    const klines = loaded.get(timeframe) ?? await loadCandles(series, timeframe);
    if (!loaded.has(timeframe)) console.log(`[Backtest] Pre-loaded ${klines.length} klines for HTF=${timeframe} (${series.symbol})`);
    loaded.set(timeframe, klines);
    candles[timeframe] = klines;
  }
  return candles;
};
