import { describe, expect, it } from 'vitest';
import { backtestRulesOf } from '../backtest-rules';
import { createMockBacktestConfig } from './helpers/mockData';

const commissionOf = (config: Parameters<typeof createMockBacktestConfig>[0]): number =>
  backtestRulesOf(createMockBacktestConfig({ commission: undefined, ...config })).commission;

describe('commission of a backtest', () => {
  it.each([
    ['the futures taker fee by default', {}, 0.0005],
    ['the spot fee', { marketType: 'SPOT' as const }, 0.001],
    ['the fee of the VIP level', { vipLevel: 1 }, 0.0004],
    ['the BNB discount on the taker fee', { useBnbDiscount: true }, 0.000375],
    ['the BNB discount on a chosen commission', { commission: 0.001, useBnbDiscount: true }, 0.00075],
    ['a chosen commission as it is', { commission: 0.001 }, 0.001],
  ])('is %s', (_name, config, expected) => {
    expect(commissionOf({ marketType: 'FUTURES', ...config })).toBeCloseTo(expected, 12);
  });
});
