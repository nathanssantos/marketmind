import type { Kline, PositionSide, TimeInterval } from '@marketmind/types';
import { INTERVAL_MS, TIME_MS } from '@marketmind/types';
import { calculateProjectionLevels, type FibonacciProjectionResult, type SwingPointWithIndex } from '@marketmind/fibonacci';
import { isBeyond, type ExtremeSide } from './localExtremes';
import { findProjectionSwing, type SwingRange } from './projectionSwings';
import { swingPointAt, type SwingPoint } from './swingPoints';

const LOOKBACK_DAYS = 14;
const MIN_LOOKBACK_CANDLES = 50;
const MAX_LOOKBACK_CANDLES = 400;
const MIN_CANDLES_FOR_A_PROJECTION = 20;

export const calculateTimeframeLookback = (interval: TimeInterval): number =>
  Math.max(MIN_LOOKBACK_CANDLES, Math.min(MAX_LOOKBACK_CANDLES, Math.floor((LOOKBACK_DAYS * TIME_MS.DAY) / INTERVAL_MS[interval])));

const extendUntil = (klines: Kline[], swing: SwingPoint, range: { from: number; to: number }): SwingPoint => {
  const side: ExtremeSide = swing.type;
  let furthest = swing;
  for (let index = range.from; index <= range.to; index += 1) {
    const candidate = swingPointAt(klines, index, side);
    if (candidate && isBeyond(side, candidate.price, furthest.price)) furthest = candidate;
  }
  return furthest;
};

const withoutType = ({ price, index, timestamp }: SwingPoint): SwingPointWithIndex => ({ price, index, timestamp });

export const calculateFibonacciProjection = (
  klines: Kline[],
  currentIndex: number,
  lookback: number | TimeInterval,
  direction: PositionSide,
  swingRange: SwingRange = 'nearest',
): FibonacciProjectionResult | null => {
  const candles = typeof lookback === 'string' ? calculateTimeframeLookback(lookback) : lookback;
  if (Math.min(currentIndex, candles) < MIN_CANDLES_FOR_A_PROJECTION) return null;

  const search = { klines, endIndex: currentIndex, lookback: candles, range: swingRange };
  let high = findProjectionSwing(search, 'high');
  let low = findProjectionSwing(search, 'low');
  if (!high || !low) return null;

  if (swingRange === 'nearest') {
    const sinceTheFirstSwing = { from: Math.min(high.index, low.index), to: currentIndex };
    high = extendUntil(klines, high, sinceTheFirstSwing);
    low = extendUntil(klines, low, sinceTheFirstSwing);
  }

  const range = high.price - low.price;
  if (range <= 0) return null;

  const swingLow = withoutType(low);
  const swingHigh = withoutType(high);
  return {
    levels: calculateProjectionLevels(swingLow, swingHigh, direction),
    swingLow,
    swingHigh,
    direction: high.index > low.index ? 'up' : 'down',
    range,
  };
};
