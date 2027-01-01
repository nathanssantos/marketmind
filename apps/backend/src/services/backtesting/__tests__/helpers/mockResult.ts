import type { BacktestMetrics, BacktestResult } from '@marketmind/types';
import { createMockBacktestConfig } from './mockData';

const METRICS: BacktestMetrics = {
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
  profitFactor: 1.5,
  maxDrawdown: 0,
  maxDrawdownPercent: 0,
  sharpeRatio: 1,
  totalCommission: 0,
  avgTradeDuration: 0,
  avgWinDuration: 0,
  avgLossDuration: 0,
};

export const createMockBacktestResult = (metrics: Partial<BacktestMetrics> = {}): BacktestResult => ({
  id: 'result',
  config: createMockBacktestConfig(),
  trades: [],
  metrics: { ...METRICS, ...metrics },
  equityCurve: [],
  startTime: '2024-01-01T00:00:00.000Z',
  endTime: '2024-01-01T00:00:01.000Z',
  duration: 1000,
  status: 'COMPLETED',
});
