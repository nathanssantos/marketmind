import type { FibonacciProjectionData, PositionSide } from '@marketmind/types';
import {
  calculateFibonacciPriceAtLevel,
  interpolateActivationPrice,
  resolveAutomaticTrailingActivation,
  shouldUpdateStopLoss,
} from '@marketmind/utils';
import { TRAILING_STOP } from '../../constants';

export { calculateFibonacciPriceAtLevel, interpolateActivationPrice, shouldUpdateStopLoss };

export interface TrailingStopCoreConfig {
  minTrailingDistancePercent?: number;
  atrMultiplier?: number;
  trailingDistancePercent?: number;
  trailingDistancePercentLong?: number;
  trailingDistancePercentShort?: number;
  useFibonacciThresholds?: boolean;
  activationPercentLong?: number;
  activationPercentShort?: number;
  forceActivated?: boolean;
}

export interface TrailingStopCoreInput {
  entryPrice: number;
  currentPrice: number;
  currentStopLoss: number | null;
  side: PositionSide;
  takeProfit?: number | null;
  swingPoints?: { price: number; type: 'high' | 'low' }[];
  atr?: number;
  highestPrice?: number;
  lowestPrice?: number;
  fibonacciProjection?: FibonacciProjectionData | null;
}

export type TrailingStopReason = 'swing_trail' | 'atr_trail' | 'progressive_trail';

export interface TrailingStopCoreResult {
  newStopLoss: number;
  reason: TrailingStopReason;
}

const DEFAULT_MIN_TRAILING_DISTANCE_PERCENT = 0.002;
const DEFAULT_ATR_MULTIPLIER = 2;
const RECENT_SWINGS = 5;
const DEFAULT_TRAILING_DISTANCE_PERCENT = TRAILING_STOP.PEAK_PROFIT_FLOOR;
const DEFAULT_TRAILING_DISTANCE_PERCENT_LONG = TRAILING_STOP.PEAK_PROFIT_FLOOR_LONG;
const DEFAULT_TRAILING_DISTANCE_PERCENT_SHORT = TRAILING_STOP.PEAK_PROFIT_FLOOR_SHORT;

export const calculateProfitPercent = (
  entryPrice: number,
  currentPrice: number,
  isLong: boolean
): number => {
  return isLong
    ? (currentPrice - entryPrice) / entryPrice
    : (entryPrice - currentPrice) / entryPrice;
};

export const calculateProgressiveFloor = (
  entryPrice: number,
  highestPrice: number | undefined,
  lowestPrice: number | undefined,
  isLong: boolean,
  trailingDistancePercent: number = DEFAULT_TRAILING_DISTANCE_PERCENT
): number | null => {
  const extremePrice = isLong ? highestPrice : lowestPrice;
  if (extremePrice === undefined) return null;

  const peakProfit = calculateProfitPercent(entryPrice, extremePrice, isLong);
  if (peakProfit <= 0) return null;

  const floorProfit = peakProfit * (1 - trailingDistancePercent);
  return entryPrice * (isLong ? 1 + floorProfit : 1 - floorProfit);
};

export const calculateATRTrailingStop = (
  extremePrice: number,
  atr: number,
  isLong: boolean,
  atrMultiplier: number
): number => {
  const atrDistance = atr * atrMultiplier;
  return isLong
    ? extremePrice - atrDistance
    : extremePrice + atrDistance;
};

export const findBestSwingStop = (
  swingPoints: { price: number; type: 'high' | 'low' }[],
  currentPrice: number,
  entryPrice: number,
  isLong: boolean,
  minDistancePercent: number
): number | null => {
  const recentPrices = swingPoints
    .filter(({ type }) => type === (isLong ? 'low' : 'high'))
    .slice(-RECENT_SWINGS)
    .map(({ price }) => price);
  const pricesBetween = (low: number, high: number): number[] => recentPrices.filter((price) => price > low && price < high);

  const validSwings = isLong ? pricesBetween(entryPrice, currentPrice) : pricesBetween(currentPrice, entryPrice);
  if (validSwings.length === 0) return null;

  const swingPrice = isLong ? Math.max(...validSwings) : Math.min(...validSwings);
  const buffer = swingPrice * minDistancePercent;
  return isLong ? swingPrice - buffer : swingPrice + buffer;
};

const TP_PROGRESS_THRESHOLD_LONG = TRAILING_STOP.TP_PROGRESS_THRESHOLD_LONG;
const TP_PROGRESS_THRESHOLD_SHORT = TRAILING_STOP.TP_PROGRESS_THRESHOLD_SHORT;

export const calculateTPProgress = (
  entryPrice: number,
  currentPrice: number,
  takeProfit: number,
  isLong: boolean
): number => {
  const totalDistance = Math.abs(takeProfit - entryPrice);
  if (totalDistance === 0) return 0;
  const currentDistance = isLong
    ? currentPrice - entryPrice
    : entryPrice - currentPrice;
  return Math.max(0, currentDistance / totalDistance);
};

export const hasReachedTPProgressThreshold = (
  entryPrice: number,
  currentPrice: number,
  takeProfit: number | null | undefined,
  fibonacciProjection: FibonacciProjectionData | null | undefined,
  isLong: boolean,
  activationPercentLong?: number,
  activationPercentShort?: number
): boolean => {
  const activationLevel = isLong
    ? (activationPercentLong ?? TP_PROGRESS_THRESHOLD_LONG)
    : (activationPercentShort ?? TP_PROGRESS_THRESHOLD_SHORT);

  const primaryPrice = calculateFibonacciPriceAtLevel(fibonacciProjection, activationLevel, isLong);
  if (primaryPrice !== null) {
    return isLong ? currentPrice >= primaryPrice : currentPrice <= primaryPrice;
  }

  const interpolatedPrice = interpolateActivationPrice(fibonacciProjection, activationLevel, isLong);
  if (interpolatedPrice !== null) {
    return isLong ? currentPrice >= interpolatedPrice : currentPrice <= interpolatedPrice;
  }

  if (takeProfit) {
    const progress = calculateTPProgress(entryPrice, currentPrice, takeProfit, isLong);
    return progress >= activationLevel;
  }

  return false;
};

interface StopCandidate {
  price: number;
  reason: TrailingStopReason;
}

const selectBestCandidate = (candidates: StopCandidate[], isLong: boolean): StopCandidate | null => {
  const [first, ...others] = candidates;
  if (!first) return null;
  const isTighter = (price: number, best: number): boolean => isLong ? price > best : price < best;
  return others.reduce((best, candidate) => isTighter(candidate.price, best.price) ? candidate : best, first);
};

export const hasFibonacciLevels = (projection: Partial<FibonacciProjectionData> | null | undefined): boolean =>
  (projection?.levels?.length ?? 0) > 0;

const hasActivated = (input: TrailingStopCoreInput, config: TrailingStopCoreConfig): boolean => {
  if (config.forceActivated) return true;

  const { side, entryPrice, currentPrice, takeProfit, fibonacciProjection } = input;
  const isLong = side === 'LONG';
  const canUseFibonacci = config.useFibonacciThresholds === true && hasFibonacciLevels(fibonacciProjection);
  const activation = resolveAutomaticTrailingActivation({
    side,
    entryPrice,
    takeProfit,
    fibonacciProjection: canUseFibonacci ? fibonacciProjection : null,
    activationLevel: isLong ? config.activationPercentLong : config.activationPercentShort,
  });
  if (activation.kind === 'never') return false;
  if (activation.kind !== 'atPrice') return true;
  return isLong ? currentPrice >= activation.price : currentPrice <= activation.price;
};

const trailingDistanceOf = (config: TrailingStopCoreConfig, isLong: boolean): number => {
  const [ofTheSide, defaultOfTheSide] = isLong
    ? [config.trailingDistancePercentLong, DEFAULT_TRAILING_DISTANCE_PERCENT_LONG]
    : [config.trailingDistancePercentShort, DEFAULT_TRAILING_DISTANCE_PERCENT_SHORT];
  return ofTheSide ?? config.trailingDistancePercent ?? defaultOfTheSide;
};

const atrStopOf = (
  { side, atr, highestPrice, lowestPrice, currentStopLoss }: TrailingStopCoreInput,
  atrMultiplier: number = DEFAULT_ATR_MULTIPLIER,
): number | null => {
  const isLong = side === 'LONG';
  const extremePrice = isLong ? highestPrice : lowestPrice;
  if (!atr || atr < 0 || extremePrice === undefined) return null;

  const atrStop = calculateATRTrailingStop(extremePrice, atr, isLong, atrMultiplier);
  return shouldUpdateStopLoss(atrStop, currentStopLoss, isLong) ? atrStop : null;
};

export const computeTrailingStopCore = (
  input: TrailingStopCoreInput,
  config: TrailingStopCoreConfig
): TrailingStopCoreResult | null => {
  if (!hasActivated(input, config)) return null;

  const { entryPrice, currentPrice, currentStopLoss, swingPoints = [], highestPrice, lowestPrice } = input;
  const isLong = input.side === 'LONG';
  const minTrailingDistancePercent = config.minTrailingDistancePercent ?? DEFAULT_MIN_TRAILING_DISTANCE_PERCENT;

  const stops: { price: number | null; reason: TrailingStopReason }[] = [
    {
      price: calculateProgressiveFloor(entryPrice, highestPrice, lowestPrice, isLong, trailingDistanceOf(config, isLong)),
      reason: 'progressive_trail',
    },
    { price: findBestSwingStop(swingPoints, currentPrice, entryPrice, isLong, minTrailingDistancePercent), reason: 'swing_trail' },
    { price: atrStopOf(input, config.atrMultiplier), reason: 'atr_trail' },
  ];
  const candidates = stops.flatMap(({ price, reason }): StopCandidate[] => price === null ? [] : [{ price, reason }]);

  const best = selectBestCandidate(candidates, isLong);
  if (!best || !shouldUpdateStopLoss(best.price, currentStopLoss, isLong)) return null;
  return { newStopLoss: best.price, reason: best.reason };
};
