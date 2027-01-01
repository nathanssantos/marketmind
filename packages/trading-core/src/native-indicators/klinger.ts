import type { Kline } from '@marketmind/types';
import { candleRangeSeries, readCandleColumns, typicalPriceSeries, type CandleColumns } from './candleColumns';
import { combineSeries, emaFromFirstValueSeries, mapSeries, valueAt, withNulls, type NumberSeries } from './series';

const DEFAULT_FAST_PERIOD = 34;
const DEFAULT_SLOW_PERIOD = 55;
const DEFAULT_SIGNAL_PERIOD = 13;

export interface KlingerResult {
  kvo: (number | null)[];
  signal: (number | null)[];
}

const volumeForceSeries = (columns: CandleColumns): NumberSeries => {
  const prices = typicalPriceSeries(columns);
  const ranges = candleRangeSeries(columns);
  const trends = mapSeries(prices, (price, index) => {
    if (index === 0) return 0;
    return price > valueAt(prices, index - 1) ? 1 : -1;
  });

  return mapSeries(columns.volume, (volume, index) => {
    if (index === 0) return 0;
    const trend = valueAt(trends, index);
    const range = valueAt(ranges, index);
    const previousRange = index === 1 ? 0 : valueAt(ranges, index - 1);
    const measured = trend === valueAt(trends, index - 1) ? previousRange + range : range;
    const force = measured === 0 ? 0 : Math.abs(2 * (range / measured) - 1);
    return volume * force * trend * 100;
  });
};

export const calculateKlinger = (
  klines: Kline[],
  fastPeriod: number = DEFAULT_FAST_PERIOD,
  slowPeriod: number = DEFAULT_SLOW_PERIOD,
  signalPeriod: number = DEFAULT_SIGNAL_PERIOD,
): KlingerResult => {
  if (fastPeriod <= 0 || slowPeriod <= 0 || signalPeriod <= 0) return { kvo: [], signal: [] };

  const force = volumeForceSeries(readCandleColumns(klines));
  const warmUp = Math.max(fastPeriod, slowPeriod);
  const oscillator = combineSeries(
    emaFromFirstValueSeries(force, fastPeriod),
    emaFromFirstValueSeries(force, slowPeriod),
    (fast, slow) => fast - slow,
  ).map((value, index) => (index < warmUp ? NaN : value));

  return { kvo: withNulls(oscillator), signal: withNulls(emaFromFirstValueSeries(oscillator, signalPeriod)) };
};
