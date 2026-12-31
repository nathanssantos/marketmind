import type { Kline, PositionSide, TimeInterval } from '@marketmind/types';
import { getKlineHigh, getKlineLow } from '@marketmind/types';
import { INTERVAL_MS, TIME_MS } from '@marketmind/types';
import {
  calculateProjectionLevels,
  type SwingPointWithIndex,
  type FibonacciProjectionResult,
} from '@marketmind/fibonacci';
import {
  findSignificantSwingHigh,
  findSignificantSwingLow,
  findNearestSwingHigh,
  findNearestSwingLow,
  validateSwingWithStructure,
  findAdaptiveFractalHigh,
  findAdaptiveFractalLow,
  findNearestFractalHigh,
  findNearestFractalLow,
} from './swingPoints';

const DEFAULT_LOOKBACK_PERIOD_MS = 14 * TIME_MS.DAY;
const MIN_LOOKBACK_CANDLES = 50;
const MAX_LOOKBACK_CANDLES = 400;

export const calculateTimeframeLookback = (interval: TimeInterval): number => {
  const intervalMs = INTERVAL_MS[interval];
  if (!intervalMs) return 100;

  const calculatedLookback = Math.floor(DEFAULT_LOOKBACK_PERIOD_MS / intervalMs);
  return Math.max(MIN_LOOKBACK_CANDLES, Math.min(MAX_LOOKBACK_CANDLES, calculatedLookback));
};

export {
  
  
  
  
  
  
  
  
  
  
  
  calculateFibonacciRetracement,
  
  
  
  
  
  
  
  
  
  
  type FibonacciProjectionResult,
} from '@marketmind/fibonacci';





export const calculateFibonacciProjection = (
  klines: Kline[],
  currentIndex: number,
  lookback: number | TimeInterval = 100,
  direction: PositionSide,
  swingRange: 'extended' | 'nearest' = 'nearest',
): FibonacciProjectionResult | null => {
  const effectiveLookback = typeof lookback === 'string'
    ? calculateTimeframeLookback(lookback)
    : lookback;

  const startIndex = Math.max(0, currentIndex - effectiveLookback);
  const endIndex = currentIndex;

  if (endIndex - startIndex < 20) return null;

  const atrMultiplier = 2.0;
  const percentThreshold = 3.0;
  const useATR = true;

  const swingHighFn = swingRange === 'nearest' ? findNearestSwingHigh : findSignificantSwingHigh;
  const fractalHighFn = swingRange === 'nearest' ? findNearestFractalHigh : findAdaptiveFractalHigh;
  const swingLowFn = swingRange === 'nearest' ? findNearestSwingLow : findSignificantSwingLow;
  const fractalLowFn = swingRange === 'nearest' ? findNearestFractalLow : findAdaptiveFractalLow;

  let highResult = swingHighFn(klines, endIndex, effectiveLookback, atrMultiplier, percentThreshold, useATR);
  if (highResult) {
    const validation = validateSwingWithStructure(klines, highResult, effectiveLookback);
    if (!validation.valid) highResult = fractalHighFn(klines, endIndex, effectiveLookback);
  } else {
    highResult = fractalHighFn(klines, endIndex, effectiveLookback);
  }
  if (!highResult) return null;

  let lowResult = swingLowFn(klines, endIndex, effectiveLookback, atrMultiplier, percentThreshold, useATR);
  if (lowResult) {
    const validation = validateSwingWithStructure(klines, lowResult, effectiveLookback);
    if (!validation.valid) lowResult = fractalLowFn(klines, endIndex, effectiveLookback);
  } else {
    lowResult = fractalLowFn(klines, endIndex, effectiveLookback);
  }
  if (!lowResult) return null;

  if (swingRange === 'nearest') {
    const scanStart = Math.min(highResult.index, lowResult.index);
    for (let i = scanStart; i <= endIndex; i++) {
      const k = klines[i]!;
      const h = getKlineHigh(k);
      const l = getKlineLow(k);
      if (h > highResult.price) highResult = { type: 'high', price: h, index: i, timestamp: Number(k.openTime) };
      if (l < lowResult.price) lowResult = { type: 'low', price: l, index: i, timestamp: Number(k.openTime) };
    }
  }

  const swingHighResult = { price: highResult.price, index: highResult.index, timestamp: highResult.timestamp };
  const swingLowResult = { price: lowResult.price, index: lowResult.index, timestamp: lowResult.timestamp };

  const swingLow: SwingPointWithIndex = {
    price: swingLowResult.price,
    index: swingLowResult.index,
    timestamp: swingLowResult.timestamp,
  };

  const swingHigh: SwingPointWithIndex = {
    price: swingHighResult.price,
    index: swingHighResult.index,
    timestamp: swingHighResult.timestamp,
  };

  const range = swingHigh.price - swingLow.price;

  if (range <= 0) return null;

  const levels = calculateProjectionLevels(swingLow, swingHigh, direction);
  const fibDirection = swingHigh.index > swingLow.index ? 'up' : 'down';

  return {
    levels,
    swingLow,
    swingHigh,
    direction: fibDirection,
    range,
  };
};

