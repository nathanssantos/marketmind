import type { BacktestMetrics, BacktestTrade } from '@marketmind/types';
import { calculateDirectionalMetrics, formatCurrency, formatPercent, type DirectionalMetrics } from '../shared-backtest-config';

export interface ComparedRun {
  pnl: number;
  pnlPct: number;
  trades: number;
  winRate: number;
  profitFactor: number;
  maxDrawdown: number;
  avgTradeDuration: number;
  long: DirectionalMetrics;
  short: DirectionalMetrics;
}

export const comparedRunOf = ({ metrics, trades }: { metrics: BacktestMetrics; trades: BacktestTrade[] }): ComparedRun => ({
  pnl: metrics.totalPnl,
  pnlPct: metrics.totalPnlPercent,
  trades: metrics.totalTrades,
  winRate: metrics.winRate,
  profitFactor: metrics.profitFactor,
  maxDrawdown: metrics.maxDrawdownPercent,
  avgTradeDuration: metrics.avgTradeDuration,
  long: calculateDirectionalMetrics(trades.filter(({ side }) => side === 'LONG')),
  short: calculateDirectionalMetrics(trades.filter(({ side }) => side === 'SHORT')),
});

export const byPnl = (a: { pnl: number }, b: { pnl: number }): number => b.pnl - a.pnl;

export const dollars = (value: number): string => `$${formatCurrency(value)}`;
export const signedDollars = (value: number): string => `${value >= 0 ? '+' : ''}${dollars(value)}`;
export const profitFactorText = (value: number): string => (value === Infinity ? '∞' : value.toFixed(2));

export const dollarsColumn = (value: number, width = 12): string => dollars(value).padStart(width);
export const percentColumn = (value: number, width = 8): string => formatPercent(value).padStart(width);
export const profitFactorColumn = (value: number, width: number): string => profitFactorText(value).padStart(width);
export const countColumn = (value: number): string => String(value).padStart(6);

export const printBanner = (title: string, width: number): void => {
  console.log(`\n${'═'.repeat(width)}`);
  console.log(`> ${title}`);
  console.log(`${'═'.repeat(width)}\n`);
};

export const printTable = ({ header, width, rows }: { header: string; width: number; rows: string[] }): void => {
  const rule = '─'.repeat(width);
  console.log(header);
  console.log(rule);
  for (const row of rows) console.log(row);
  console.log(rule);
};
