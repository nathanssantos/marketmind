import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { rsiSeries } from './rsi';
import { windowSumSeries, withNulls } from './series';

export interface CumulativeRSIResult {
  values: (number | null)[];
  rsiValues: (number | null)[];
}

export const calculateCumulativeRSI = (klines: Kline[], rsiPeriod = 2, sumPeriod = 2): CumulativeRSIResult => {
  const strength = rsiSeries(klines.map(getKlineClose), rsiPeriod);
  return { values: withNulls(windowSumSeries(strength, sumPeriod)), rsiValues: withNulls(strength) };
};
