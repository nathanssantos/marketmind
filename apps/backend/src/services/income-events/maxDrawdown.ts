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

export const computeDrawdown = (
  points: EquityStep[],
  initialBalance: number,
  measureFrom?: number,
): Drawdown => {
  let runningBalance = initialBalance;
  let peak = initialBalance;
  let maxDrawdown = 0;
  const measureStart = measureFrom ?? -Infinity;
  let started = measureFrom === undefined;

  for (const [index, point] of points.entries()) {
    if (!started && point.time >= measureStart) {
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
