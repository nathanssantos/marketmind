import { describe, expect, it } from 'vitest';
import { finiteOrZero, toChartPoint } from './equityCurve';

const TIMESTAMP = '2026-04-27T12:00:00.000Z';

describe('toChartPoint', () => {
  it('measures the real profit against the capital plus the net transfers', () => {
    const point = toChartPoint({
      timestamp: TIMESTAMP,
      pnl: 20,
      balance: 1_320,
      cumulativeNetTransfers: 200,
      cumulativePnl: 130,
      cumulativeFees: 8,
      cumulativeFunding: -2,
    }, 1_000, 'en');

    expect(point).toMatchObject({ equity: 1_320, breakeven: 1_200, realProfit: 120, realProfitPercent: 10 });
  });

  it('counts a running total that was not sent as zero', () => {
    const point = toChartPoint({ timestamp: TIMESTAMP, pnl: 0, balance: 1_000 }, 1_000, 'en');

    expect(point).toMatchObject({ breakeven: 1_000, cumulativePnl: 0, cumulativeFees: 0, cumulativeFunding: 0, realProfit: 0 });
  });
});

describe('finiteOrZero', () => {
  it.each([[null, 0], [undefined, 0], [NaN, 0], [Infinity, 0], [-12.5, -12.5]])('reads %s as %s', (amount, expected) => {
    expect(finiteOrZero(amount)).toBe(expected);
  });
});
