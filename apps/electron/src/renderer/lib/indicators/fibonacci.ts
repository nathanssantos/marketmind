import type { Kline } from '@marketmind/types';
import { getKlineHigh, getKlineLow } from '@marketmind/types';
import {
  calculateFibonacciRetracement as fibCalcRetracement,
} from '@marketmind/fibonacci';

interface FibonacciLevel {
  level: number;
  price: number;
  label: string;
}

export interface FibonacciResult {
  levels: FibonacciLevel[];
  swingHigh: number;
  swingLow: number;
  direction: 'up' | 'down';
}

export const calculateAutoFibonacci = (
  klines: Kline[],
  lookback = 50,
): FibonacciResult | null => {
  if (klines.length === 0 || klines.length < lookback) return null;

  const recentKlines = klines.slice(-lookback);

  let highestIndex = 0;
  let lowestIndex = 0;
  let highestValue = -Infinity;
  let lowestValue = Infinity;

  recentKlines.forEach((kline, i) => {
    const high = getKlineHigh(kline);
    const low = getKlineLow(kline);

    if (high > highestValue) {
      highestValue = high;
      highestIndex = i;
    }

    if (low < lowestValue) {
      lowestValue = low;
      lowestIndex = i;
    }
  });

  const direction = highestIndex > lowestIndex ? 'up' : 'down';
  const levels = fibCalcRetracement(highestValue, lowestValue, direction);

  return {
    levels,
    swingHigh: highestValue,
    swingLow: lowestValue,
    direction,
  };
};
