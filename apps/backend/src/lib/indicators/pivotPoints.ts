import type { Kline, PivotPoint } from '@marketmind/types';
import { getKlineHigh, getKlineLow } from '@marketmind/types';

const DEFAULT_PIVOT_LOOKBACK = 5;
const DEFAULT_PIVOT_LOOKAHEAD = 2;







const findPivotHighs = (
  klines: Kline[],
  lookback: number = DEFAULT_PIVOT_LOOKBACK,
  lookahead: number = DEFAULT_PIVOT_LOOKAHEAD
): PivotPoint[] => {
  const pivots: PivotPoint[] = [];

  for (let i = lookback; i < klines.length - lookahead; i++) {
    const currentKline = klines[i];
    if (!currentKline) continue;

    const currentHigh = getKlineHigh(currentKline);

    let isPivot = true;

    for (let j = i - lookback; j < i; j++) {
      const kline = klines[j];
      if (!kline) continue;

      if (getKlineHigh(kline) >= currentHigh) {
        isPivot = false;
        break;
      }
    }

    if (!isPivot) continue;

    for (let j = i + 1; j <= i + lookahead; j++) {
      const kline = klines[j];
      if (!kline) continue;

      if (getKlineHigh(kline) >= currentHigh) {
        isPivot = false;
        break;
      }
    }

    if (isPivot) {
      pivots.push({
        index: i,
        price: currentHigh,
        openTime: currentKline.openTime,
        type: 'high',
      });
    }
  }

  return pivots;
};

const findPivotLows = (
  klines: Kline[],
  lookback: number = DEFAULT_PIVOT_LOOKBACK,
  lookahead: number = DEFAULT_PIVOT_LOOKAHEAD
): PivotPoint[] => {
  const pivots: PivotPoint[] = [];

  for (let i = lookback; i < klines.length - lookahead; i++) {
    const currentKline = klines[i];
    if (!currentKline) continue;

    const currentLow = getKlineLow(currentKline);

    let isPivot = true;

    for (let j = i - lookback; j < i; j++) {
      const kline = klines[j];
      if (!kline) continue;

      if (getKlineLow(kline) <= currentLow) {
        isPivot = false;
        break;
      }
    }

    if (!isPivot) continue;

    for (let j = i + 1; j <= i + lookahead; j++) {
      const kline = klines[j];
      if (!kline) continue;

      if (getKlineLow(kline) <= currentLow) {
        isPivot = false;
        break;
      }
    }

    if (isPivot) {
      pivots.push({
        index: i,
        price: currentLow,
        openTime: currentKline.openTime,
        type: 'low',
      });
    }
  }

  return pivots;
};

export const findPivotPoints = (
  klines: Kline[],
  lookback?: number,
  lookahead?: number
): PivotPoint[] => {
  const highs = findPivotHighs(klines, lookback, lookahead);
  const lows = findPivotLows(klines, lookback, lookahead);

  return [...highs, ...lows].sort((a, b) => a.index - b.index);
};




