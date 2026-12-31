import { describe, expect, it } from 'vitest';
import { getStrategyMomentumType, getStrategyStrategyType, getStrategyVolumeType } from './strategy-filter-types';

const typesOf = (id: string) => [getStrategyStrategyType(id), getStrategyMomentumType(id), getStrategyVolumeType(id)];

describe('strategy filter types', () => {
  it.each(['strong-candle-breakout', 'three-candle-momentum'])('knows the type of the coded strategy %s', (id) => {
    expect(typesOf(id)).toEqual(['TREND_FOLLOWING', 'BREAKOUT', 'BREAKOUT']);
  });

  it('reads the type declared by a strategy on disk', () => {
    expect(getStrategyStrategyType('hull-ma-trend')).toBe('TREND_FOLLOWING');
  });

  it('treats an unknown strategy as any type', () => {
    expect(typesOf('not-a-strategy')).toEqual(['ANY', 'ANY', 'ANY']);
  });
});
