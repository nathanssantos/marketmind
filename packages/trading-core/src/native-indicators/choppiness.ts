import type { Kline } from '@marketmind/types';
import { readCandleColumns, trueRangeFromFirstCandleSeries } from './candleColumns';
import { combineSeries, highestSeries, lowestSeries, windowSumSeries, withNulls } from './series';

const DEFAULT_CHOPPINESS_PERIOD = 14;

export interface ChoppinessResult {
  values: (number | null)[];
}

export const calculateChoppiness = (klines: Kline[], period: number = DEFAULT_CHOPPINESS_PERIOD): ChoppinessResult => {
  if (period <= 1) return { values: [] };

  const columns = readCandleColumns(klines);
  const travelled = windowSumSeries(trueRangeFromFirstCandleSeries(columns), period);
  const spread = combineSeries(highestSeries(columns.high, period), lowestSeries(columns.low, period), (top, bottom) => top - bottom);

  return {
    values: withNulls(combineSeries(travelled, spread, (distance, range) =>
      range > 0 && distance > 0 ? (100 * Math.log10(distance / range)) / Math.log10(period) : NaN)),
  };
};
