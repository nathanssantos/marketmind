import { describe, expect, it } from 'vitest';
import { calculateRiskToStop, hasReachedDailyLoss, hasReachedMaxPositions } from '../entryLimits';

describe('hasReachedMaxPositions', () => {
  it('refuses another position from the configured maximum on', () => {
    expect(hasReachedMaxPositions({ openPositions: 1, maxConcurrentPositions: 2 })).toBe(false);
    expect(hasReachedMaxPositions({ openPositions: 2, maxConcurrentPositions: 2 })).toBe(true);
    expect(hasReachedMaxPositions({ openPositions: 7, maxConcurrentPositions: 2 })).toBe(true);
  });

  it('lets an add in, because it opens no other position', () => {
    expect(hasReachedMaxPositions({ openPositions: 2, maxConcurrentPositions: 2, isAdd: true })).toBe(false);
  });
});

describe('calculateRiskToStop', () => {
  it('sums the loss of each entry at its stop', () => {
    const positions = [{ entryPrice: 100, quantity: 1, stopLoss: 95 }, { entryPrice: 106, quantity: 0.5, stopLoss: 95 }];

    expect(calculateRiskToStop({ side: 'LONG', positions })).toBe(10.5);
  });

  it('nets the profit a stop already locks', () => {
    const positions = [{ entryPrice: 100, quantity: 1, stopLoss: 103 }, { entryPrice: 106, quantity: 2, stopLoss: 103 }];

    expect(calculateRiskToStop({ side: 'LONG', positions })).toBe(3);
  });

  it('is zero when every stop is in profit', () => {
    expect(calculateRiskToStop({ side: 'LONG', positions: [{ entryPrice: 100, quantity: 1, stopLoss: 103 }] })).toBe(0);
  });

  it('measures a short above its entry', () => {
    expect(calculateRiskToStop({ side: 'SHORT', positions: [{ entryPrice: 100, quantity: 2, stopLoss: 104 }] })).toBe(8);
  });
});

describe('hasReachedDailyLoss', () => {
  it.each([
    [-49, undefined, false],
    [-50, undefined, true],
    [-48, 2, false],
    [-48, 3, true],
    [10, 61, true],
  ])('with %s today and %s at risk under a limit of 50 is %s', (dailyPnl, newTradeRisk, reached) => {
    expect(hasReachedDailyLoss({ dailyPnl, maxDailyLoss: 50, newTradeRisk })).toBe(reached);
  });
});
