import type { Kline } from '@marketmind/types';
import { getKlineClose, getKlineHigh, getKlineLow } from '@marketmind/types';

const MIDDLE_OF_THE_BAR = 0.5;

export interface IBSResult {
  values: (number | null)[];
}

export const calculateIBS = (klines: Kline[]): IBSResult => ({
  values: klines.map((kline) => {
    const low = getKlineLow(kline);
    const range = getKlineHigh(kline) - low;
    return range === 0 ? MIDDLE_OF_THE_BAR : (getKlineClose(kline) - low) / range;
  }),
});
