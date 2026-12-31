import type { Kline } from '@marketmind/types';
import { readCandleColumns } from './candleColumns';
import { highestSeries, lowestSeries, valueAt, withNulls } from './series';

export interface NDayHighLowResult {
  isNDayHigh: boolean[];
  isNDayLow: boolean[];
  highestClose: (number | null)[];
  lowestClose: (number | null)[];
  highestHigh: (number | null)[];
  lowestLow: (number | null)[];
}

export const calculateNDayHighLow = (klines: Kline[], period = 7): NDayHighLowResult => {
  const { high, low, close } = readCandleColumns(klines);
  const highestClose = highestSeries(close, period);
  const lowestClose = lowestSeries(close, period);

  return {
    isNDayHigh: close.map((value, index) => value >= valueAt(highestClose, index)),
    isNDayLow: close.map((value, index) => value <= valueAt(lowestClose, index)),
    highestClose: withNulls(highestClose),
    lowestClose: withNulls(lowestClose),
    highestHigh: withNulls(highestSeries(high, period)),
    lowestLow: withNulls(lowestSeries(low, period)),
  };
};
