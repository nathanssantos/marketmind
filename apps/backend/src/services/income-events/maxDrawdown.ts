import { calculateDrawdownPercent } from '@marketmind/risk';
import type { IncomeType } from '../../constants/income-types';
import type { EquityCurvePoint } from './dailyAggregate';

export const EQUITY_CURVE_TYPES: readonly IncomeType[] = [
  'REALIZED_PNL',
  'COMMISSION',
  'FUNDING_FEE',
  'TRANSFER',
];

export type EquityStep = Pick<EquityCurvePoint, 'time' | 'delta' | 'incomeType'>;

export interface Drawdown {
  current: number;
  max: number;
}

/**
 * Current and max drawdown (%) measured on the deposit-neutralized equity curve.
 *
 * The curve is rebuilt chronologically from income events seeded at
 * `initialBalance`. PnL / fee / funding events move the running balance and
 * count toward drawdown. TRANSFER events (deposits/withdrawals) shift BOTH
 * the running balance and the peak by the same amount, so they never register
 * as a gain or a drawdown — matching how trading platforms report drawdown.
 *
 * `measureFrom` restricts the measured window: balance/peak still accumulate
 * over earlier history, but the peak resets to the balance at the window start
 * so the result is the worst peak-to-trough within the selected period. Omit
 * it (period 'all') to measure across the entire history.
 */
export const computeDrawdown = (
  points: EquityStep[],
  initialBalance: number,
  measureFrom?: number,
): Drawdown => {
  let runningBalance = initialBalance;
  let peak = initialBalance;
  let maxDrawdown = 0;
  let started = measureFrom === undefined;

  for (const [index, point] of points.entries()) {
    if (!started && point.time >= measureFrom!) {
      peak = runningBalance;
      started = true;
    }

    runningBalance += point.delta;

    if (point.incomeType === 'TRANSFER') peak += point.delta;

    const moreAtTheSameInstant = points[index + 1]?.time === point.time;
    if (moreAtTheSameInstant) continue;

    if (runningBalance > peak) {
      peak = runningBalance;
    } else if (started) {
      maxDrawdown = Math.max(maxDrawdown, calculateDrawdownPercent(peak, runningBalance));
    }
  }

  return { current: calculateDrawdownPercent(peak, runningBalance), max: maxDrawdown };
};

export const computeMaxDrawdown = (
  points: EquityStep[],
  initialBalance: number,
  measureFrom?: number,
): number => computeDrawdown(points, initialBalance, measureFrom).max;
