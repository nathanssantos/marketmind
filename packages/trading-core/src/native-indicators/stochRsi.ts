import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { rsiSeries } from './rsi';
import { highestSeries, isMissing, lowestSeries, mapSeries, smaSeries, valueAt, withNulls, type NumberSeries } from './series';

const MIDDLE_OF_THE_SCALE = 50;
const SMALLEST_RSI_RANGE = 1e-9;

export interface StochRSIResult {
  k: (number | null)[];
  d: (number | null)[];
}

const smoothedOverItsOwnOutput = (source: NumberSeries, period: number): NumberSeries => {
  const result = [...source];
  for (let end = period - 1; end < result.length; end += 1) {
    let sum = 0;
    for (let index = end - period + 1; index <= end; index += 1) sum += valueAt(result, index);
    if (!isMissing(sum)) result[end] = sum / period;
  }
  return result;
};

export const calculateStochRSI = (
  klines: Kline[],
  rsiPeriod = 14,
  stochPeriod = 14,
  kSmooth = 3,
  dSmooth = 3,
): StochRSIResult => {
  const strength = rsiSeries(klines.map(getKlineClose), rsiPeriod);
  const highest = highestSeries(strength, stochPeriod);
  const lowest = lowestSeries(strength, stochPeriod);
  const position = mapSeries(strength, (value, index) => {
    const bottom = valueAt(lowest, index);
    const range = valueAt(highest, index) - bottom;
    return range < SMALLEST_RSI_RANGE ? MIDDLE_OF_THE_SCALE : ((value - bottom) / range) * 100;
  });
  const k = smoothedOverItsOwnOutput(position, kSmooth);

  return { k: withNulls(k), d: withNulls(smaSeries(k, dSmooth)) };
};
