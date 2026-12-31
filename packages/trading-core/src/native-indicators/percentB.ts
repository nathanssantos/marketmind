import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { calculateBollingerBandsArray } from './bollingerBands';

const MIDDLE_OF_THE_BAND = 0.5;

export interface PercentBResult {
  values: (number | null)[];
}

export const calculatePercentBSeries = (klines: Kline[], period = 20, deviations = 2): PercentBResult => {
  const bands = calculateBollingerBandsArray(klines, period, deviations);

  return {
    values: klines.map((kline, index) => {
      const band = bands[index];
      if (!band) return null;
      const width = band.upper - band.lower;
      return width === 0 ? MIDDLE_OF_THE_BAND : (getKlineClose(kline) - band.lower) / width;
    }),
  };
};
