import { TIME_MS, type BacktestMetrics } from '@marketmind/types';
import { mean } from './statistics';

interface MetricsTrade {
  pnl: number;
  netPnl: number;
  pnlPercent: number;
  commission: number;
  entryTime: string | number;
  exitTime?: string | number | null;
}

const TRADING_DAYS_PER_YEAR = 252;

const toTimestamp = (time: string | number): number =>
  typeof time === 'string' ? new Date(time).getTime() : time;

const durationMinutesOf = ({ entryTime, exitTime }: MetricsTrade): number =>
  exitTime ? (toTimestamp(exitTime) - toTimestamp(entryTime)) / TIME_MS.MINUTE : 0;

const totalOf = (trades: MetricsTrade[], valueOf: (trade: MetricsTrade) => number): number =>
  trades.reduce((sum, trade) => sum + valueOf(trade), 0);

const averageOf = (trades: MetricsTrade[], valueOf: (trade: MetricsTrade) => number): number =>
  mean(trades.map(valueOf));

const peakPnlOf = (trades: MetricsTrade[]): number => {
  let cumulative = 0;
  let peak = 0;
  for (const { netPnl } of trades) {
    cumulative += netPnl;
    peak = Math.max(peak, cumulative);
  }
  return peak;
};

const profitFactorOf = (totalWins: number, totalLosses: number): number => {
  if (totalLosses > 0) return totalWins / totalLosses;
  return totalWins > 0 ? Infinity : 0;
};

const sharpeRatioOf = (returns: number[]): number => {
  if (returns.length < 2) return 0;
  const average = mean(returns);
  const variance = returns.reduce((sum, value) => sum + Math.pow(value - average, 2), 0) / (returns.length - 1);
  const deviation = Math.sqrt(variance);
  return deviation > 0 ? (average / deviation) * Math.sqrt(TRADING_DAYS_PER_YEAR) : 0;
};

const metricsWithoutTrades = (maxDrawdown: number, maxDrawdownPercent: number): BacktestMetrics => ({
  totalTrades: 0,
  winningTrades: 0,
  losingTrades: 0,
  winRate: 0,
  totalPnl: 0,
  totalPnlPercent: 0,
  avgPnl: 0,
  avgPnlPercent: 0,
  grossWinRate: 0,
  grossProfitFactor: 0,
  totalGrossPnl: 0,
  avgWin: 0,
  avgLoss: 0,
  largestWin: 0,
  largestLoss: 0,
  profitFactor: 0,
  maxDrawdown,
  maxDrawdownPercent,
  totalCommission: 0,
  avgTradeDuration: 0,
  avgWinDuration: 0,
  avgLossDuration: 0,
});

export const calculateBacktestMetrics = (
  trades: MetricsTrade[],
  initialCapital: number,
  maxDrawdown: number,
  maxDrawdownPercent?: number,
): BacktestMetrics => {
  if (trades.length === 0) return metricsWithoutTrades(maxDrawdown, maxDrawdownPercent ?? 0);

  const winners = trades.filter(({ pnl }) => pnl > 0);
  const losers = trades.filter(({ pnl }) => pnl <= 0);
  const totalPnl = totalOf(trades, ({ netPnl }) => netPnl);
  const totalWins = totalOf(winners, ({ pnl }) => pnl);
  const totalLosses = Math.abs(totalOf(losers, ({ pnl }) => pnl));
  const winRate = (winners.length / trades.length) * 100;
  const profitFactor = profitFactorOf(totalWins, totalLosses);
  const peakEquity = initialCapital + peakPnlOf(trades);

  return {
    totalTrades: trades.length,
    winningTrades: winners.length,
    losingTrades: losers.length,
    winRate,
    totalPnl,
    totalPnlPercent: (totalPnl / initialCapital) * 100,
    avgPnl: totalPnl / trades.length,
    avgPnlPercent: averageOf(trades, ({ pnlPercent }) => pnlPercent),
    grossWinRate: winRate,
    grossProfitFactor: profitFactor,
    totalGrossPnl: totalOf(trades, ({ pnl }) => pnl),
    avgWin: winners.length > 0 ? totalWins / winners.length : 0,
    avgLoss: losers.length > 0 ? totalLosses / losers.length : 0,
    largestWin: winners.length > 0 ? Math.max(...winners.map(({ pnl }) => pnl)) : 0,
    largestLoss: losers.length > 0 ? Math.min(...losers.map(({ pnl }) => pnl)) : 0,
    profitFactor,
    maxDrawdown,
    maxDrawdownPercent: maxDrawdownPercent ?? (peakEquity > 0 ? (maxDrawdown / peakEquity) * 100 : 0),
    totalCommission: totalOf(trades, ({ commission }) => commission),
    avgTradeDuration: averageOf(trades, durationMinutesOf),
    avgWinDuration: averageOf(winners, durationMinutesOf),
    avgLossDuration: averageOf(losers, durationMinutesOf),
    sharpeRatio: sharpeRatioOf(trades.map(({ pnlPercent }) => pnlPercent)),
  };
};
