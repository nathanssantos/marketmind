import type { FibonacciProjectionData, Kline, TrailingStopOptimizationConfig } from '@marketmind/types';
import type { TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { computeTrailingStop } from './compute-trailing-stop';
import { type TrailingStopUpdate } from './trailing-stop-config';
import { calculateProfitPercent } from './compute-trailing-stop';

interface SwingPoint {
  type: 'high' | 'low';
  price: number;
  timestamp: number;
}

export interface TrailingReading {
  currentPrice: number;
  swingPoints: SwingPoint[];
  klines: Kline[];
  atr: number | undefined;
}

const numberOrNull = (stored: string | null): number | null => stored ? parseFloat(stored) : null;

export const formatProfitPercent = (execution: TradeExecution, currentPrice: number): string =>
  `${(calculateProfitPercent(parseFloat(execution.entryPrice), currentPrice, execution.side === 'LONG') * 100).toFixed(2)}%`;

const extremeSinceActivation = (execution: TradeExecution, currentPrice: number): number => {
  if (!execution.trailingActivatedAt) return currentPrice;
  return execution.side === 'LONG'
    ? Math.max(numberOrNull(execution.highestPriceSinceTrailingActivation) ?? currentPrice, currentPrice)
    : Math.min(numberOrNull(execution.lowestPriceSinceTrailingActivation) ?? currentPrice, currentPrice);
};

const swingPointsAfterEntry = (execution: TradeExecution, { klines, swingPoints }: TrailingReading): SwingPoint[] | null => {
  const entryTime = new Date(execution.openedAt).getTime();
  const [entryCandle, firstCandleAfterEntry] = klines.filter((kline) => kline.closeTime > entryTime);
  if (!entryCandle || Date.now() < entryCandle.closeTime) return null;

  const trailsFrom = firstCandleAfterEntry?.openTime ?? entryCandle.closeTime;
  return swingPoints.filter(({ timestamp }) => timestamp >= trailsFrom);
};

export const computeTrailingCandidate = (
  execution: TradeExecution,
  reading: TrailingReading,
  config: TrailingStopOptimizationConfig,
  fibonacciProjection: FibonacciProjectionData | null,
): TrailingStopUpdate | null => {
  const swingPoints = swingPointsAfterEntry(execution, reading);
  if (!swingPoints) return null;

  const { currentPrice, atr } = reading;
  const entryPrice = parseFloat(execution.entryPrice);
  const oldStopLoss = numberOrNull(execution.stopLoss);
  const currentExtremePrice = extremeSinceActivation(execution, currentPrice);

  const result = computeTrailingStop({
    entryPrice,
    currentPrice,
    currentStopLoss: oldStopLoss,
    side: execution.side,
    takeProfit: numberOrNull(execution.takeProfit),
    swingPoints: swingPoints.map(({ price, type }) => ({ price, type })),
    atr,
    highestPrice: currentExtremePrice,
    lowestPrice: currentExtremePrice,
    fibonacciProjection,
  }, config);
  if (!result) return null;

  const isFirstActivation = !execution.trailingActivatedAt;
  logger.trace({
    executionId: execution.id,
    symbol: execution.symbol,
    side: execution.side,
    entryPrice,
    currentPrice,
    profitPercent: formatProfitPercent(execution, currentPrice),
    oldStopLoss,
    newStopLoss: result.newStopLoss,
    reason: result.reason,
    isFirstActivation,
  }, 'Trailing stop candidate computed (pre-offset)');

  return {
    executionId: execution.id,
    oldStopLoss,
    newStopLoss: result.newStopLoss,
    reason: result.reason,
    isFirstActivation,
    currentExtremePrice,
  };
};
