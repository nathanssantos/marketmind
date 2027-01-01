import type { FairValueGap, FVGResult, Kline } from '@marketmind/types';
import { getKlineHigh, getKlineLow } from '@marketmind/types';

const isFilledBy = (gap: FairValueGap, kline: Kline): boolean =>
  gap.type === 'bullish' ? getKlineLow(kline) <= gap.low : getKlineHigh(kline) >= gap.high;

const gapAround = (before: Kline, middle: Kline, after: Kline, index: number): FairValueGap | null => {
  const shared = { index, filled: false, timestamp: middle.openTime };
  if (getKlineLow(after) > getKlineHigh(before)) {
    return { ...shared, type: 'bullish', high: getKlineLow(after), low: getKlineHigh(before) };
  }
  if (getKlineHigh(after) < getKlineLow(before)) {
    return { ...shared, type: 'bearish', high: getKlineLow(before), low: getKlineHigh(after) };
  }
  return null;
};

export const calculateFVG = (klines: Kline[]): FVGResult => {
  const gaps: FairValueGap[] = [];
  let openGaps: FairValueGap[] = [];

  klines.forEach((after, index) => {
    const before = klines[index - 2];
    const middle = klines[index - 1];
    if (!before || !middle) return;

    openGaps = openGaps.filter((gap) => {
      gap.filled = isFilledBy(gap, after);
      return !gap.filled;
    });
    const gap = gapAround(before, middle, after, index - 1);
    if (!gap) return;
    gaps.push(gap);
    openGaps.push(gap);
  });

  return { gaps };
};
