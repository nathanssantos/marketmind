import type { PositionSide } from '@marketmind/types';
import { FIBONACCI_RETRACEMENT_LEVELS, FIBONACCI_ALL_LEVELS, formatFibonacciLabel } from './levels';
import type { FibonacciLevelData, SwingPointWithIndex } from './types';

export const calculateFibonacciRetracement = (
  swingHigh: number,
  swingLow: number,
  direction: 'up' | 'down' = 'up',
): FibonacciLevelData[] => {
  const range = swingHigh - swingLow;

  return FIBONACCI_RETRACEMENT_LEVELS.map((level) => {
    const price =
      direction === 'up' ? swingHigh - range * level : swingLow + range * level;

    return {
      level,
      price,
      label: formatFibonacciLabel(level),
    };
  });
};


export const calculateProjectionLevels = (
  swingLow: SwingPointWithIndex,
  swingHigh: SwingPointWithIndex,
  direction: PositionSide,
): FibonacciLevelData[] => {
  const range = swingHigh.price - swingLow.price;

  if (range <= 0) return [];

  return FIBONACCI_ALL_LEVELS.map((level) => {
    let price: number;

    if (level <= 1) {
      price = direction === 'LONG'
        ? swingLow.price + range * level
        : swingHigh.price - range * level;
    } else {
      const extensionAmount = range * (level - 1);
      price = direction === 'LONG'
        ? swingHigh.price + extensionAmount
        : swingLow.price - extensionAmount;
    }

    return {
      level,
      price,
      label: formatFibonacciLabel(level),
    };
  });
};
