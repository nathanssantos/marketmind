import type { Kline } from '@marketmind/types';
import { directionalMovesOf, readCandleColumns, trueRangeSeries } from './candleColumns';
import { combineSeries, windowSumSeries, withNulls, type NumberSeries } from './series';

const DEFAULT_DMI_PERIOD = 14;

export interface DMIResult {
  plusDI: (number | null)[];
  minusDI: (number | null)[];
  dx: (number | null)[];
}

const percentOf = (part: number, whole: number): number => (whole === 0 ? 0 : (part / whole) * 100);

export const calculateDMI = (klines: Kline[], period: number = DEFAULT_DMI_PERIOD): DMIResult => {
  if (period <= 0) return { plusDI: [], minusDI: [], dx: [] };

  const columns = readCandleColumns(klines);
  const ranges = windowSumSeries(trueRangeSeries(columns), period);
  const moves = directionalMovesOf(columns);
  const shareOfRange = (move: NumberSeries): NumberSeries => combineSeries(windowSumSeries(move, period), ranges, percentOf);
  const plusDI = shareOfRange(moves.up);
  const minusDI = shareOfRange(moves.down);

  return {
    plusDI: withNulls(plusDI),
    minusDI: withNulls(minusDI),
    dx: withNulls(combineSeries(plusDI, minusDI, (plus, minus) => percentOf(Math.abs(plus - minus), plus + minus))),
  };
};
