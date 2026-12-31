import type { PositionSide } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { calculateFiboTargetPrice, evaluateFiboPyramidTrigger, storedFiboLevels, usedFiboLevels, type FiboLevel } from '../fibonacci-pyramid-evaluator';

const LEVELS: FiboLevel[] = ['1', '1.272', '1.618'];

interface TriggerCase {
  usedLevels?: FiboLevel[];
  enabledLevels?: FiboLevel[];
}

const triggerAt = (direction: PositionSide, currentPrice: number, { usedLevels = [], enabledLevels = LEVELS }: TriggerCase = {}) =>
  evaluateFiboPyramidTrigger({
    usedLevels, direction, entryPrice: 100, stopLoss: direction === 'LONG' ? 90 : 110, currentPrice,
    config: { enabledLevels, leverage: 1, leverageAware: true, baseScaleFactor: 0.8 },
  });

describe('calculateFiboTargetPrice', () => {
  it.each([
    ['1', 110, 90],
    ['1.272', 112.72, 87.28],
    ['1.618', 116.18, 83.82],
    ['2', 120, 80],
    ['2.618', 126.18, 73.82],
    ['3', 130, 70],
    ['4.236', 142.36, 57.64],
  ] as const)('puts level %s that many risks past the entry', (level, long, short) => {
    expect(calculateFiboTargetPrice(100, 90, 'LONG', level)).toBeCloseTo(long, 8);
    expect(calculateFiboTargetPrice(100, 110, 'SHORT', level)).toBeCloseTo(short, 8);
  });

  it('stays on the entry when there is no risk', () => {
    expect(calculateFiboTargetPrice(100, 100, 'LONG', '1.618')).toBe(100);
  });
});

describe('evaluateFiboPyramidTrigger', () => {
  it.each([
    ['LONG', 110, 112.72],
    ['SHORT', 90, 87.28],
  ] as const)('triggers a %s exactly on the level', (direction, currentPrice, nextPrice) => {
    expect(triggerAt(direction, currentPrice)).toEqual({
      canPyramid: true, triggerLevel: '1', reachedLevels: ['1'], nextLevel: '1.272', priceAtLevel: currentPrice,
      distanceToNextPercent: expect.closeTo(Math.abs(nextPrice - currentPrice) / currentPrice * 100, 8), reason: 'Fibonacci 1 level reached',
    });
  });

  it.each([
    ['LONG', 109.99],
    ['SHORT', 90.01],
  ] as const)('waits while a %s is just short of the level', (direction, currentPrice) => {
    expect(triggerAt(direction, currentPrice).canPyramid).toBe(false);
  });

  it('tells which level it waits for and how far it is', () => {
    expect(triggerAt('LONG', 105)).toEqual({
      canPyramid: false, triggerLevel: null, nextLevel: '1', priceAtLevel: 110, distanceToNextPercent: expect.closeTo(4.7619, 4), reason: 'Waiting for Fibonacci 1 level (110.0000)',
    });
  });

  it.each([
    ['LONG', 98],
    ['LONG', 100],
    ['SHORT', 102],
    ['SHORT', 100],
  ] as const)('refuses a %s at %i, not in profit', (direction, currentPrice) => {
    expect(triggerAt(direction, currentPrice)).toMatchObject({ canPyramid: false, reason: 'Position not in profit', nextLevel: '1' });
  });

  it('triggers the furthest level a jump reached and reports the ones it passed', () => {
    expect(triggerAt('LONG', 120)).toMatchObject({ triggerLevel: '1.618', reachedLevels: LEVELS, nextLevel: null, distanceToNextPercent: null });
  });

  it('goes through the levels one entry at a time', () => {
    expect(triggerAt('LONG', 112, { usedLevels: ['1'] })).toMatchObject({ canPyramid: false, nextLevel: '1.272' });
    expect(triggerAt('LONG', 112.72, { usedLevels: ['1'] })).toMatchObject({ triggerLevel: '1.272', nextLevel: '1.618' });
    expect(triggerAt('LONG', 116.18, { usedLevels: ['1', '1.272'] })).toMatchObject({ triggerLevel: '1.618', nextLevel: null });
  });

  it.each([
    ['every level is used', { usedLevels: LEVELS }],
    ['no level is enabled', { enabledLevels: [] }],
  ])('refuses when %s', (_state, levels) => {
    expect(triggerAt('LONG', 130, levels)).toEqual({
      canPyramid: false, triggerLevel: null, nextLevel: null, priceAtLevel: null, distanceToNextPercent: null, reason: 'All enabled Fibonacci levels have been triggered',
    });
  });

  it('follows the enabled levels from the nearest one', () => {
    expect(triggerAt('LONG', 110, { enabledLevels: ['1.618', '1', '1.272'] })).toMatchObject({ triggerLevel: '1', nextLevel: '1.272' });
    expect(triggerAt('LONG', 110, { enabledLevels: ['2', '3'] })).toMatchObject({ canPyramid: false, nextLevel: '2', priceAtLevel: 120 });
  });
});

describe('the used levels stored with a trade', () => {
  it('reads back the levels that were stored, once each', () => {
    expect(usedFiboLevels(storedFiboLevels(['1', '1.272', '1']))).toEqual(['1', '1.272']);
  });

  it('stores nothing when no level was used', () => {
    expect(storedFiboLevels([])).toBeNull();
    expect(usedFiboLevels(null)).toEqual([]);
  });

  it('skips a stored level it does not know', () => {
    expect(usedFiboLevels('1,9.9')).toEqual(['1']);
  });
});
