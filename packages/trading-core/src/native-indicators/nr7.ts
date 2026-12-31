import type { Kline } from '@marketmind/types';
import { candleRangeSeries, readCandleColumns } from './candleColumns';
import { lowestSeries, withNulls } from './series';

export interface NR7Result {
  isNR7: boolean[];
  ranges: (number | null)[];
  minRange: (number | null)[];
}

export const calculateNR7 = (klines: Kline[], period = 7): NR7Result => {
  const ranges = candleRangeSeries(readCandleColumns(klines));

  return {
    isNR7: ranges.map((range, index) =>
      index >= period - 1 && ranges.slice(index - period + 1, index).every((previous) => previous > range)),
    ranges,
    minRange: withNulls(lowestSeries(ranges, period)),
  };
};
