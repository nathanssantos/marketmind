import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { combineSeries, emaSeries, withNulls } from './series';

const DEFAULT_TEMA_PERIOD = 21;

export interface TEMAResult {
  values: (number | null)[];
}

export const calculateTEMA = (klines: Kline[], period: number = DEFAULT_TEMA_PERIOD): TEMAResult => {
  if (period <= 0) return { values: [] };
  const first = emaSeries(klines.map(getKlineClose), period);
  const second = emaSeries(first, period);
  const third = emaSeries(second, period);
  const lagRemoved = combineSeries(first, second, (once, twice) => 3 * once - 3 * twice);
  return { values: withNulls(combineSeries(lagRemoved, third, (partial, thrice) => partial + thrice)) };
};
