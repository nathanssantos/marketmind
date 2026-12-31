import type { PositionSide } from '@marketmind/types';
import {
  FIBONACCI_TARGET_VALUES,
  type FibonacciTargetLevelNumeric,
} from '@marketmind/fibonacci';
import { logger } from '../../logging/logger';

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

interface FiboPyramidTrigger {
  usedLevels: readonly FiboLevel[];
  direction: PositionSide;
  entryPrice: number;
  stopLoss: number;
  currentPrice: number;
  config: FiboPyramidConfig;
}

export const evaluateFiboPyramidTrigger = ({ usedLevels, direction, entryPrice, stopLoss, currentPrice, config }: FiboPyramidTrigger): FiboPyramidEvaluation => {
  const sortedLevels = [...config.enabledLevels].sort(
    (a, b) => FIBO_LEVEL_VALUES[a] - FIBO_LEVEL_VALUES[b]
  );

  const untriggeredLevels = sortedLevels.filter(
    (level) => !usedLevels.includes(level)
  );

  const priceOf = (level: FiboLevel): number => calculateFiboTargetPrice(entryPrice, stopLoss, direction, level);
  const waitingFor = (nextLevel: FiboLevel | null): Pick<FiboPyramidEvaluation, 'nextLevel' | 'priceAtLevel' | 'distanceToNextPercent'> => {
    const priceAtLevel = nextLevel ? priceOf(nextLevel) : null;
    const distanceToNextPercent = priceAtLevel ? Math.abs((priceAtLevel - currentPrice) / currentPrice) * 100 : null;
    return { nextLevel, priceAtLevel, distanceToNextPercent };
  };

  const [firstLevel] = untriggeredLevels;
  if (!firstLevel) {
    return { canPyramid: false, triggerLevel: null, ...waitingFor(null), reason: 'All enabled Fibonacci levels have been triggered' };
  }

  const hasReached = (price: number): boolean => (direction === 'LONG' ? currentPrice >= price : currentPrice <= price);
  const isInProfit = currentPrice !== entryPrice && hasReached(entryPrice);
  if (!isInProfit) {
    return { canPyramid: false, triggerLevel: null, ...waitingFor(firstLevel), reason: 'Position not in profit' };
  }

  const reachedLevels = untriggeredLevels.filter((level) => hasReached(priceOf(level)));
  for (const level of reachedLevels) {
    logger.info({
      direction,
      level,
      levelPrice: priceOf(level).toFixed(4),
      currentPrice: currentPrice.toFixed(4),
    }, '[FiboPyramid] Fibonacci level reached');
  }

  const triggerLevel = reachedLevels.at(-1);
  if (triggerLevel) {
    const remainingLevels = untriggeredLevels.filter((level) => !reachedLevels.includes(level));
    return {
      canPyramid: true,
      triggerLevel,
      reachedLevels,
      ...waitingFor(remainingLevels[0] ?? null),
      priceAtLevel: priceOf(triggerLevel),
      reason: `Fibonacci ${triggerLevel} level reached`,
    };
  }

  return {
    canPyramid: false,
    triggerLevel: null,
    ...waitingFor(firstLevel),
    reason: `Waiting for Fibonacci ${firstLevel} level (${priceOf(firstLevel).toFixed(4)})`,
  };
};
