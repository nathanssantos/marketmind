import { describe, expect, it } from 'vitest';
import { checkEntryLevels } from '../rewardToRisk';

describe('checkEntryLevels', () => {
  it.each([
    ['LONG', 100, 95, 110, 2, null],
    ['LONG', 104, 95, 110, 6 / 9, 'REWARD_TOO_SMALL'],
    ['LONG', 111, 95, 110, -1 / 16, 'REWARD_TOO_SMALL'],
    ['LONG', 95, 95, 110, null, 'STOP_ALREADY_PASSED'],
    ['LONG', 94, 95, undefined, null, 'STOP_ALREADY_PASSED'],
    ['LONG', 100, 95, undefined, null, null],
    ['LONG', 100, undefined, 110, null, null],
    ['LONG', 100, 0, 200, 1, null],
    ['SHORT', 100, 105, 90, 2, null],
    ['SHORT', 96, 105, 90, 6 / 9, 'REWARD_TOO_SMALL'],
    ['SHORT', 106, 105, 90, null, 'STOP_ALREADY_PASSED'],
  ] as const)('%s at %s with stop %s and target %s gives %s, refusal %s', (side, entryPrice, stopLoss, takeProfit, rewardToRisk, refusal) => {
    const check = checkEntryLevels({ side, entryPrice, stopLoss, takeProfit, minRewardToRisk: 1 });

    expect(check.refusal).toBe(refusal);
    if (rewardToRisk === null) expect(check.rewardToRisk).toBeNull();
    else expect(check.rewardToRisk).toBeCloseTo(rewardToRisk, 10);
  });

  it('accepts a reward of exactly the minimum', () => {
    expect(checkEntryLevels({ side: 'LONG', entryPrice: 100, stopLoss: 95, takeProfit: 105, minRewardToRisk: 1 }).refusal).toBeNull();
  });
});
