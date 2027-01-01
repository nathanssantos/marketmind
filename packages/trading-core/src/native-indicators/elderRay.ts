import type { Kline } from '@marketmind/types';
import { readCandleColumns } from './candleColumns';
import { combineSeries, emaSeries, withNulls, type NumberSeries } from './series';

const DEFAULT_ELDER_PERIOD = 13;

export interface ElderRayResult {
  bullPower: (number | null)[];
  bearPower: (number | null)[];
}

export const calculateElderRay = (klines: Kline[], period: number = DEFAULT_ELDER_PERIOD): ElderRayResult => {
  if (period <= 0) return { bullPower: [], bearPower: [] };

  const { high, low, close } = readCandleColumns(klines);
  const average = emaSeries(close, period);
  const distanceFromAverage = (prices: NumberSeries): (number | null)[] =>
    withNulls(combineSeries(prices, average, (price, mean) => price - mean));

  return { bullPower: distanceFromAverage(high), bearPower: distanceFromAverage(low) };
};
