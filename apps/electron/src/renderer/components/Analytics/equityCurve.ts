import type { RouterOutputs } from '@renderer/services/trpc';
import { UTC_DAY_FORMAT } from '@renderer/utils/currencyFormatter';

type EquityPoint = RouterOutputs['analytics']['getEquityCurve'][number];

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

export const toChartPoint = (point: EquityPoint, initialCapital: number, language: string): EquityChartPoint => {
  const breakeven = initialCapital + point.cumulativeNetTransfers;
  const realProfit = point.balance - breakeven;

  return {
    time: new Date(point.timestamp).toLocaleDateString(language, UTC_DAY_FORMAT),
    equity: point.balance,
    breakeven,
    cumulativePnl: point.cumulativePnl,
    cumulativeFees: point.cumulativeFees,
    cumulativeFunding: point.cumulativeFunding,
    realProfit,
    realProfitPercent: breakeven > 0 ? (realProfit / breakeven) * 100 : 0,
  };
};
