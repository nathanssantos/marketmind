import type { RouterOutputs } from '@renderer/services/trpc';
import { UTC_DAY_FORMAT } from '@renderer/utils/currencyFormatter';

type StoredEquityPoint = RouterOutputs['analytics']['getEquityCurve'][number];
type RunningTotal = 'cumulativeNetTransfers' | 'cumulativePnl' | 'cumulativeFees' | 'cumulativeFunding';
type EquityPoint = Omit<StoredEquityPoint, RunningTotal> & Partial<Pick<StoredEquityPoint, RunningTotal>>;

export interface EquityChartPoint {
  time: string;
  equity: number;
  breakeven: number;
  cumulativePnl: number;
  cumulativeFees: number;
  cumulativeFunding: number;
  realProfit: number;
  realProfitPercent: number;
}

export type EquitySeries = 'cumulativePnl' | 'cumulativeFees' | 'cumulativeFunding';

export interface SeriesStyle {
  series: EquitySeries;
  label: string;
  color: string | undefined;
}

export const finiteOrZero = (amount: number | null | undefined): number =>
  typeof amount === 'number' && Number.isFinite(amount) ? amount : 0;

export const toChartPoint = (point: EquityPoint, initialCapital: number, language: string): EquityChartPoint => {
  const breakeven = initialCapital + (point.cumulativeNetTransfers ?? 0);
  const realProfit = point.balance - breakeven;

  return {
    time: new Date(point.timestamp).toLocaleDateString(language, UTC_DAY_FORMAT),
    equity: point.balance,
    breakeven,
    cumulativePnl: point.cumulativePnl ?? 0,
    cumulativeFees: point.cumulativeFees ?? 0,
    cumulativeFunding: point.cumulativeFunding ?? 0,
    realProfit,
    realProfitPercent: breakeven > 0 ? (realProfit / breakeven) * 100 : 0,
  };
};
