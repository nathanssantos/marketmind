import type { Kline } from '@marketmind/types';
import { readCandleColumns, trueRangeSeries } from './candleColumns';
import { combineSeries, mapSeries, valueAt, windowSumSeries, withNulls, type NumberSeries } from './series';

const DEFAULT_VORTEX_PERIOD = 14;

export interface VortexResult {
  viPlus: (number | null)[];
  viMinus: (number | null)[];
}

export const calculateVortex = (klines: Kline[], period: number = DEFAULT_VORTEX_PERIOD): VortexResult => {
  if (period <= 0) return { viPlus: [], viMinus: [] };

  const columns = readCandleColumns(klines);
  const ranges = windowSumSeries(trueRangeSeries(columns), period);
  const vortex = (own: NumberSeries, previousOpposite: NumberSeries): (number | null)[] => {
    const movement = mapSeries(own, (price, index) => Math.abs(price - valueAt(previousOpposite, index - 1)));
    return withNulls(combineSeries(windowSumSeries(movement, period), ranges, (moved, range) => (range === 0 ? NaN : moved / range)));
  };

  return { viPlus: vortex(columns.high, columns.low), viMinus: vortex(columns.low, columns.high) };
};
