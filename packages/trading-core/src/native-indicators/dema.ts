import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { combineSeries, emaSeries, withNulls } from './series';

const DEFAULT_DEMA_PERIOD = 21;

export interface DEMAResult {
  values: (number | null)[];
}

export const calculateDEMA = (klines: Kline[], period: number = DEFAULT_DEMA_PERIOD): DEMAResult => {
  if (period <= 0) return { values: [] };
  const average = emaSeries(klines.map(getKlineClose), period);
  return { values: withNulls(combineSeries(average, emaSeries(average, period), (first, second) => 2 * first - second)) };
};
