import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';

export const calculateSMA = (klines: Kline[], period: number): (number | null)[] => {
  if (period <= 0 || klines.length === 0) return [];

  const result: (number | null)[] = new Array(klines.length);
  let windowSum = 0;

  for (let i = 0; i < klines.length; i++) {
    windowSum += getKlineClose(klines[i]!);

    if (i >= period) windowSum -= getKlineClose(klines[i - period]!);

    result[i] = i < period - 1 ? null : windowSum / period;
  }

  return result;
};


