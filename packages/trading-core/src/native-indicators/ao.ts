import type { Kline } from '@marketmind/types';
import { medianPriceSeries, readCandleColumns } from './candleColumns';
import { combineSeries, smaSeries, withNulls } from './series';

const DEFAULT_FAST_PERIOD = 5;
const DEFAULT_SLOW_PERIOD = 34;

export interface AOResult {
  values: (number | null)[];
}

export const calculateAO = (
  klines: Kline[],
  fastPeriod: number = DEFAULT_FAST_PERIOD,
  slowPeriod: number = DEFAULT_SLOW_PERIOD,
): AOResult => {
  if (fastPeriod <= 0 || fastPeriod >= slowPeriod) return { values: [] };

  const prices = medianPriceSeries(readCandleColumns(klines));
  return { values: withNulls(combineSeries(smaSeries(prices, fastPeriod), smaSeries(prices, slowPeriod), (fast, slow) => fast - slow)) };
};
