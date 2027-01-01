import { beforeEach, describe, expect, it, vi } from 'vitest';
import { candlesOf, line } from './helpers/candles';

const { mockComputeMulti } = vi.hoisted(() => ({ mockComputeMulti: vi.fn() }));

vi.mock('../services/pine/PineIndicatorService', () => ({
  PineIndicatorService: class {
    computeMulti = mockComputeMulti;
  },
}));

import { checkStochasticRecoveryCondition } from '../services/filters';

const KLINES = candlesOf(line({ count: 40, from: 100, step: 1 }), { interval: '5m' });

const decide = (direction: 'LONG' | 'SHORT', kValues: (number | null)[]) => {
  mockComputeMulti.mockResolvedValue({ k: kValues, d: kValues });
  return checkStochasticRecoveryCondition(KLINES.slice(), direction);
};

const mirrored = (kValues: (number | null)[]) => kValues.map((k) => (k === null ? null : 100 - k));

const CASES: Array<[string, (number | null)[], boolean]> = [
  ['recovering from the extreme', [70, 60, 15, 25, 35], true],
  ['still at the extreme', [70, 60, 15], true],
  ['back past the midpoint', [70, 15, 40, 55], false],
  ['pulling back after the recovery was over', [15, 40, 60, 45], false],
  ['pulling back without ever reaching the extreme', [70, 60, 45, 40], false],
  ['the midpoint touched after the extreme', [15, 50, 45], false],
  ['a gap in the values since the extreme', [15, null, 30], true],
  ['no earlier value to show the extreme', [null, null, 40], false],
];

describe('checkStochasticRecoveryCondition', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(CASES)('LONG %s', async (_, kValues, isAllowed) => {
    expect((await decide('LONG', kValues)).isAllowed).toBe(isAllowed);
  });

  it.each(CASES)('SHORT mirrored, %s', async (_, kValues, isAllowed) => {
    expect((await decide('SHORT', mirrored(kValues))).isAllowed).toBe(isAllowed);
  });

  it('reports the current values', async () => {
    expect(await decide('LONG', [15, 30])).toMatchObject({ currentK: 30, currentD: 30, isOversold: false, isOverbought: false });
  });

  it('says how many candles are missing', async () => {
    const result = await checkStochasticRecoveryCondition(KLINES.slice(0, 10), 'LONG');

    expect(result.currentK).toBeNull();
    expect(result.reason).toContain('insufficient klines');
  });
});
