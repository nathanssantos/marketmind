import { describe, expect, it } from 'vitest';
import type { IncomeType } from '../../../constants/income-types';
import type { EquityCurvePoint } from '../dailyAggregate';
import { computeDrawdown, computeMaxDrawdown } from '../maxDrawdown';

let clock = 0;
const point = (incomeType: IncomeType, delta: number): EquityCurvePoint => {
  clock += 1;
  return { time: clock, cumulative: 0, delta, incomeType };
};

describe('computeMaxDrawdown', () => {
  it('measures peak-to-trough on the realized-PnL curve', () => {
    const points = [
      point('REALIZED_PNL', 200),
      point('REALIZED_PNL', -300),
      point('REALIZED_PNL', 100),
    ];

    expect(computeMaxDrawdown(points, 1000)).toBeCloseTo(25, 5);
  });

  it('does NOT let a deposit register as a recovery', () => {
    const withDeposit = [
      point('REALIZED_PNL', 200),
      point('REALIZED_PNL', -300),
      point('TRANSFER', 500),
    ];

    expect(computeMaxDrawdown(withDeposit, 1000)).toBeCloseTo(25, 5);
  });

  it('does NOT let a withdrawal register as a drawdown', () => {
    const withWithdrawal = [
      point('REALIZED_PNL', 500),
      point('TRANSFER', -600),
    ];

    expect(computeMaxDrawdown(withWithdrawal, 1000)).toBeCloseTo(0, 5);
  });

  it('preserves a drawdown that happened before a later deposit', () => {
    const points = [
      point('REALIZED_PNL', -300),
      point('TRANSFER', 5000),
    ];

    expect(computeMaxDrawdown(points, 1000)).toBeCloseTo(30, 5);
  });

  it('counts commission and funding toward the curve', () => {
    const points = [
      point('REALIZED_PNL', 100),
      point('COMMISSION', -50),
      point('FUNDING_FEE', -100),
    ];
    expect(computeMaxDrawdown(points, 1000)).toBeCloseTo((150 / 1100) * 100, 5);
  });

  it('restricts the measured window with measureFrom', () => {
    const t1 = point('REALIZED_PNL', -500);
    const t2 = point('REALIZED_PNL', 600);
    const windowStart = t2.time;
    const t3 = point('REALIZED_PNL', -100);

    const dd = computeMaxDrawdown([t1, t2, t3], 1000, windowStart);
    expect(dd).toBeCloseTo((100 / 1100) * 100, 5);
  });

  it('returns 0 for an empty curve', () => {
    expect(computeMaxDrawdown([], 1000)).toBe(0);
  });
});

describe('computeDrawdown', () => {
  it('reports the drop from the last peak, not the worst one', () => {
    const points = [point('REALIZED_PNL', -400), point('REALIZED_PNL', 600), point('REALIZED_PNL', -120)];

    expect(computeDrawdown(points, 1000)).toEqual({ current: 10, max: 40 });
  });

  it('keeps the drop when a deposit arrives after the loss', () => {
    const points = [point('REALIZED_PNL', -200), point('TRANSFER', 1000)];

    expect(computeDrawdown(points, 1000).current).toBe(10);
  });
});
