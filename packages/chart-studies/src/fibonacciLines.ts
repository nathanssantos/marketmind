import type { FibonacciDrawing, FibonacciLevel } from './types';

interface FibonacciLeg {
  lowPrice: number;
  highPrice: number;
  direction: 'up' | 'down';
}

export interface FibonacciLine {
  level: number;
  price: number;
  label?: string;
}

export const GOLDEN_ZONE_START = 0.382;
export const GOLDEN_ZONE_END = 0.35;
const DEEPEST_RETRACEMENT = 0.886;
const FIRST_EXTENSION = 1.382;
const HIDDEN_LEVELS: ReadonlySet<number> = new Set([DEEPEST_RETRACEMENT, FIRST_EXTENSION]);

export const fibonacciPriceAt = ({ lowPrice, highPrice, direction }: FibonacciLeg, level: number): number => {
  const reach = (highPrice - lowPrice) * level;
  return direction === 'up' ? lowPrice + reach : highPrice - reach;
};

export const fibonacciLegOf = ({ swingLowPrice, swingHighPrice, direction }: FibonacciDrawing): FibonacciLeg => ({
  lowPrice: Math.min(swingLowPrice, swingHighPrice),
  highPrice: Math.max(swingLowPrice, swingHighPrice),
  direction,
});

export const fibonacciLinesOf = (drawing: FibonacciDrawing): FibonacciLine[] => {
  if (drawing.levels.length === 0) return [];
  const visible: FibonacciLevel[] = drawing.levels.filter(({ level }) => !HIDDEN_LEVELS.has(level));
  return [...visible, { level: GOLDEN_ZONE_END, price: fibonacciPriceAt(fibonacciLegOf(drawing), GOLDEN_ZONE_END) }];
};
