import type { PineStrategy } from './types';

export const supportsTimeframe = (strategy: PineStrategy, interval: string): boolean => {
  const timeframes = strategy.metadata.timeframes ?? [];
  return timeframes.length === 0 || timeframes.includes(interval);
};
