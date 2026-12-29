import type { PositionLike } from './types';

export interface PositionCount {
  openPositions: number;
  maxConcurrentPositions: number;
  isAdd?: boolean;
}

export const hasReachedMaxPositions = ({ openPositions, maxConcurrentPositions, isAdd = false }: PositionCount): boolean =>
  !isAdd && openPositions >= maxConcurrentPositions;

export interface StoppedPosition extends PositionLike {
  stopLoss: number;
}

export interface StoppedPositions {
  side: 'LONG' | 'SHORT';
  positions: StoppedPosition[];
}

export const calculateRiskToStop = ({ side, positions }: StoppedPositions): number => {
  const direction = side === 'LONG' ? 1 : -1;
  const lossAtStop = positions.reduce(
    (loss, { entryPrice, quantity, stopLoss }) => loss + direction * (entryPrice - stopLoss) * quantity,
    0
  );
  return Math.max(0, lossAtStop);
};

export interface DailyLoss {
  dailyPnl: number;
  maxDailyLoss: number;
  newTradeRisk?: number;
}

export const hasReachedDailyLoss = ({ dailyPnl, maxDailyLoss, newTradeRisk = 0 }: DailyLoss): boolean =>
  dailyPnl <= -maxDailyLoss || dailyPnl - newTradeRisk < -maxDailyLoss;
