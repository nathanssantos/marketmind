import type { BaseFilterResult, Kline, PositionSide } from '@marketmind/types';
import { getKlineClose, getKlineHigh, getKlineLow } from '@marketmind/types';
import { calculateFVG } from '@marketmind/trading-core';

const MIN_KLINES_REQUIRED = 4;
const GAP_LOOKBACK_KLINES = 500;
const PERCENT = 100;

export const checkFvgCondition = (klines: Kline[], direction: PositionSide, proximityPercent: number): BaseFilterResult => {
  const signal = klines.at(-1);
  const previous = klines.at(-2);
  if (klines.length < MIN_KLINES_REQUIRED || !signal || !previous) {
    return { isAllowed: false, reason: `No data: insufficient klines (${klines.length} < ${MIN_KLINES_REQUIRED})` };
  }

  const type = direction === 'LONG' ? 'bullish' : 'bearish';
  const openGaps = calculateFVG(klines.slice(-GAP_LOOKBACK_KLINES)).gaps.filter((gap) => gap.type === type && !gap.filled);
  if (openGaps.length === 0) return { isAllowed: false, reason: `No open ${type} gap` };

  const price = getKlineClose(signal);
  const proximity = proximityPercent / PERCENT;
  const isNearAGap = openGaps.some((gap) => {
    const isPriceNear = price >= gap.low * (1 - proximity) && price <= gap.high * (1 + proximity);
    const didPreviousCandleTouch = getKlineHigh(previous) >= gap.low && getKlineLow(previous) <= gap.high;
    return isPriceNear || didPreviousCandleTouch;
  });

  return isNearAGap
    ? { isAllowed: true, reason: `Price is near an open ${type} gap` }
    : { isAllowed: false, reason: `Price is far from every open ${type} gap` };
};
