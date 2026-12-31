import type { Kline } from '@marketmind/types';
import { readCandleColumns, trueRangeFromFirstCandleSeries } from './candleColumns';
import { smoothedSeries } from './series';

const DEFAULT_ATR_PERIOD = 14;

export const calculateATR = (klines: Kline[], period = DEFAULT_ATR_PERIOD): number[] =>
  smoothedSeries(
    trueRangeFromFirstCandleSeries(readCandleColumns(klines)),
    period,
    (previous, range) => (previous * (period - 1) + range) / period,
  );
