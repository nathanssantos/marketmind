import type { BacktestMetrics } from '@marketmind/types';

const PNL_WEIGHT = 0.6;
const SHARPE_WEIGHT = 0.4;
const SHARPE_TO_PNL_SCALE = 10;

export interface Performance {
  totalTrades: number;
  winRate: number;
  totalPnlPercent: number;
  profitFactor: number;
  maxDrawdownPercent: number;
  sharpeRatio: number;
}

export interface DirectionPerformance {
  trades: number;
  winRate: number;
  pnlPercent: number;
  avgTradePercent: number;
}

export interface PerformanceByDirection {
  long: DirectionPerformance;
  short: DirectionPerformance;
}

export interface AveragePerformance {
  avgPnl: number;
  avgSharpe: number;
  avgWinRate: number;
  totalTrades: number;
  score: number;
}

export const performanceOf = ({ totalTrades, winRate, totalPnlPercent, profitFactor, maxDrawdownPercent, sharpeRatio }: BacktestMetrics): Performance => ({
  totalTrades,
  winRate,
  totalPnlPercent,
  profitFactor,
  maxDrawdownPercent,
  sharpeRatio: sharpeRatio ?? 0,
});

export const sumOf = <Row>(rows: Row[], valueOf: (row: Row) => number): number => rows.reduce((sum, row) => sum + valueOf(row), 0);

export const averageOf = <Row>(rows: Row[], valueOf: (row: Row) => number): number => sumOf(rows, valueOf) / rows.length;

export const summarizeTrades = (trades: { pnlPercent?: number }[]): DirectionPerformance => {
  const pnlPercent = sumOf(trades, (trade) => trade.pnlPercent ?? 0);
  const wins = trades.filter((trade) => (trade.pnlPercent ?? 0) > 0).length;
  return {
    trades: trades.length,
    winRate: trades.length > 0 ? (wins / trades.length) * 100 : 0,
    pnlPercent,
    avgTradePercent: trades.length > 0 ? pnlPercent / trades.length : 0,
  };
};

export const splitByDirection = (trades: { side: string; pnlPercent?: number }[]): PerformanceByDirection => ({
  long: summarizeTrades(trades.filter(({ side }) => side === 'LONG')),
  short: summarizeTrades(trades.filter(({ side }) => side === 'SHORT')),
});

export const averagePerformanceOf = (rows: Pick<Performance, 'totalPnlPercent' | 'sharpeRatio' | 'winRate' | 'totalTrades'>[]): AveragePerformance => {
  const avgPnl = averageOf(rows, (row) => row.totalPnlPercent);
  const avgSharpe = averageOf(rows, (row) => row.sharpeRatio);
  return {
    avgPnl,
    avgSharpe,
    avgWinRate: averageOf(rows, (row) => row.winRate),
    totalTrades: sumOf(rows, (row) => row.totalTrades),
    score: avgPnl * PNL_WEIGHT + avgSharpe * SHARPE_TO_PNL_SCALE * SHARPE_WEIGHT,
  };
};

export const averagePnlByDirectionOf = (rows: PerformanceByDirection[]): { avgLongPnl: number; avgShortPnl: number } => ({
  avgLongPnl: averageOf(rows, ({ long }) => long.pnlPercent),
  avgShortPnl: averageOf(rows, ({ short }) => short.pnlPercent),
});

export const byBestScore = (a: { score: number }, b: { score: number }): number => b.score - a.score;

export const byBestAveragePnl = (a: { avgPnl: number }, b: { avgPnl: number }): number => b.avgPnl - a.avgPnl;
