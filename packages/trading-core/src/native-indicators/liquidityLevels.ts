import { localExtremeIndices, priceLineOfNumbers, type ExtremeSide } from './localExtremes';

export interface LiquidityLevel {
  price: number;
  type: 'support' | 'resistance';
  strength: number;
  touches: number;
  firstIndex: number;
  lastIndex: number;
}

export interface LiquidityLevelsConfig {
  lookback: number;
  tolerance: number;
  minTouches: number;
  strengthDecay: number;
}

const DEFAULT_CONFIG: LiquidityLevelsConfig = {
  lookback: 50,
  tolerance: 0.002,
  minTouches: 2,
  strengthDecay: 0.95,
};

const SWING_NEIGHBOURS = { left: 2, right: 2 };
const STRENGTH_PER_TOUCH = 25;
const MAX_STRENGTH = 100;

const levelsOnSide = (prices: number[], side: ExtremeSide, config: LiquidityLevelsConfig): LiquidityLevel[] =>
  localExtremeIndices(priceLineOfNumbers(prices), side, SWING_NEIGHBOURS).flatMap((swingIndex) => {
    const level = prices[swingIndex] ?? NaN;
    const laterTouches = prices.flatMap((price, index) =>
      index > swingIndex && Math.abs(price - level) / level <= config.tolerance ? [index] : []);
    const touches = laterTouches.length + 1;
    if (touches < config.minTouches) return [];

    const lastIndex = laterTouches.at(-1) ?? swingIndex;
    const age = prices.length - 1 - lastIndex;
    return [{
      price: level,
      type: side === 'high' ? 'resistance' as const : 'support' as const,
      strength: Math.min(MAX_STRENGTH, Math.round(touches * STRENGTH_PER_TOUCH * Math.pow(config.strengthDecay, age))),
      touches,
      firstIndex: swingIndex,
      lastIndex,
    }];
  });

export const calculateLiquidityLevels = (
  highs: number[],
  lows: number[],
  closes: number[],
  config: Partial<LiquidityLevelsConfig> = {},
): LiquidityLevel[] => {
  const settings = { ...DEFAULT_CONFIG, ...config };
  const length = Math.min(highs.length, lows.length, closes.length);
  if (length < settings.lookback) return [];

  const start = Math.max(0, length - settings.lookback);
  return [
    ...levelsOnSide(highs.slice(start, length), 'high', settings),
    ...levelsOnSide(lows.slice(start, length), 'low', settings),
  ]
    .map((level) => ({ ...level, firstIndex: start + level.firstIndex, lastIndex: start + level.lastIndex }))
    .sort((first, second) => second.strength - first.strength);
};
