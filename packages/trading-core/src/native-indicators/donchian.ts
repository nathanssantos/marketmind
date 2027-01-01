import type { Kline } from '@marketmind/types';
import { readCandleColumns } from './candleColumns';
import { combineSeries, highestSeries, lowestSeries, withNulls } from './series';

const DEFAULT_DONCHIAN_PERIOD = 20;

export interface DonchianResult {
  upper: (number | null)[];
  middle: (number | null)[];
  lower: (number | null)[];
}

export const calculateDonchian = (klines: Kline[], period = DEFAULT_DONCHIAN_PERIOD): DonchianResult => {
  const { high, low } = readCandleColumns(klines);
  const upper = highestSeries(high, period);
  const lower = lowestSeries(low, period);

  return {
    upper: withNulls(upper),
    middle: withNulls(combineSeries(upper, lower, (top, bottom) => (top + bottom) / 2)),
    lower: withNulls(lower),
  };
};
