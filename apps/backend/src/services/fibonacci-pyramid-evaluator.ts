import type { PositionSide } from '@marketmind/types';
import {
  FIBONACCI_TARGET_VALUES,
  type FibonacciTargetLevelNumeric,
} from '@marketmind/fibonacci';
import { logger } from './logger';

export type FiboLevel = FibonacciTargetLevelNumeric;

export interface FiboPyramidConfig {
  enabledLevels: FiboLevel[];
  leverage: number;
  leverageAware: boolean;
  baseScaleFactor: number;
}

export interface FiboPyramidEvaluation {
  canPyramid: boolean;
  triggerLevel: FiboLevel | null;
  reachedLevels?: FiboLevel[];
  nextLevel: FiboLevel | null;
  priceAtLevel: number | null;
  distanceToNextPercent: number | null;
  reason: string;
}

const FIBO_LEVEL_VALUES = FIBONACCI_TARGET_VALUES;

export const usedFiboLevels = (stored: string | null): FiboLevel[] =>
  (stored?.split(',') ?? []).filter((level): level is FiboLevel => level in FIBO_LEVEL_VALUES);

export const storedFiboLevels = (levels: FiboLevel[]): string | null =>
  levels.length > 0 ? [...new Set(levels)].join(',') : null;

export const calculateFiboTargetPrice = (
  entryPrice: number,
  stopLoss: number,
  direction: PositionSide,
  fiboLevel: FiboLevel
): number => {
  const risk = Math.abs(entryPrice - stopLoss);
  const multiplier = FIBO_LEVEL_VALUES[fiboLevel];

  return direction === 'LONG'
    ? entryPrice + risk * multiplier
    : entryPrice - risk * multiplier;
};

export const evaluateFiboPyramidTrigger = (
  usedLevels: readonly FiboLevel[],
  direction: PositionSide,
  entryPrice: number,
  stopLoss: number,
  currentPrice: number,
  config: FiboPyramidConfig
): FiboPyramidEvaluation => {
  const sortedLevels = [...config.enabledLevels].sort(
    (a, b) => FIBO_LEVEL_VALUES[a] - FIBO_LEVEL_VALUES[b]
  );

  const untriggeredLevels = sortedLevels.filter(
    (level) => !usedLevels.includes(level)
  );

  if (untriggeredLevels.length === 0) {
    return {
      canPyramid: false,
      triggerLevel: null,
      nextLevel: null,
      priceAtLevel: null,
      distanceToNextPercent: null,
      reason: 'All enabled Fibonacci levels have been triggered',
    };
  }

  const inProfit = direction === 'LONG'
    ? currentPrice > entryPrice
    : currentPrice < entryPrice;

  if (!inProfit) {
    const nextLevel = untriggeredLevels[0] ?? null;
    const nextLevelPrice = nextLevel
      ? calculateFiboTargetPrice(entryPrice, stopLoss, direction, nextLevel)
      : null;

    return {
      canPyramid: false,
      triggerLevel: null,
      nextLevel,
      priceAtLevel: nextLevelPrice,
      distanceToNextPercent: nextLevelPrice
        ? Math.abs((nextLevelPrice - currentPrice) / currentPrice) * 100
        : null,
      reason: 'Position not in profit',
    };
  }

  const reachedLevels: FiboLevel[] = [];

  for (const level of untriggeredLevels) {
    const levelPrice = calculateFiboTargetPrice(entryPrice, stopLoss, direction, level);

    const levelReached = direction === 'LONG'
      ? currentPrice >= levelPrice
      : currentPrice <= levelPrice;

    if (levelReached) {
      reachedLevels.push(level);

      logger.info({
        direction,
        level,
        levelPrice: levelPrice.toFixed(4),
        currentPrice: currentPrice.toFixed(4),
      }, '[FiboPyramid] Fibonacci level reached');
    }
  }

  const triggeredLevel = reachedLevels[reachedLevels.length - 1];
  if (triggeredLevel) {
    const remainingLevels = untriggeredLevels.filter((level) => !reachedLevels.includes(level));
    const nextLevel = remainingLevels[0] ?? null;
    const nextLevelPrice = nextLevel
      ? calculateFiboTargetPrice(entryPrice, stopLoss, direction, nextLevel)
      : null;

    return {
      canPyramid: true,
      triggerLevel: triggeredLevel,
      reachedLevels,
      nextLevel,
      priceAtLevel: calculateFiboTargetPrice(entryPrice, stopLoss, direction, triggeredLevel),
      distanceToNextPercent: nextLevelPrice
        ? Math.abs((nextLevelPrice - currentPrice) / currentPrice) * 100
        : null,
      reason: `Fibonacci ${triggeredLevel} level reached`,
    };
  }

  const nextLevel = untriggeredLevels[0] ?? null;
  const nextLevelPrice = nextLevel
    ? calculateFiboTargetPrice(entryPrice, stopLoss, direction, nextLevel)
    : null;

  return {
    canPyramid: false,
    triggerLevel: null,
    nextLevel,
    priceAtLevel: nextLevelPrice,
    distanceToNextPercent: nextLevelPrice
      ? Math.abs((nextLevelPrice - currentPrice) / currentPrice) * 100
      : null,
    reason: `Waiting for Fibonacci ${nextLevel} level (${nextLevelPrice?.toFixed(4) ?? 'N/A'})`,
  };
};

export const getFiboLevelsWithPrices = (
  entryPrice: number,
  stopLoss: number,
  direction: PositionSide,
  enabledLevels: FiboLevel[]
): Array<{ level: FiboLevel; price: number; percentFromEntry: number }> => {
  return enabledLevels.map((level) => {
    const price = calculateFiboTargetPrice(entryPrice, stopLoss, direction, level);
    const percentFromEntry = Math.abs((price - entryPrice) / entryPrice) * 100;

    return { level, price, percentFromEntry };
  });
};
