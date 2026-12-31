import type { TradeExecution } from '../../db/schema';
import { pnlOf, twoDecimals } from './closed-trades';

interface SetupStats {
  setupType: string;
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  totalPnL: number;
  avgPnL: number;
  winRate: number;
}

export const summarizeBySetup = (trades: TradeExecution[]): SetupStats[] => {
  const statsBySetup = new Map<string, SetupStats>();
  for (const trade of trades) {
    const setupType = trade.setupType ?? '';
    const stats = statsBySetup.get(setupType) ?? { setupType, totalTrades: 0, winningTrades: 0, losingTrades: 0, totalPnL: 0, avgPnL: 0, winRate: 0 };
    const pnl = pnlOf(trade);
    stats.totalTrades++;
    stats.totalPnL += pnl;
    if (pnl > 0) stats.winningTrades++;
    else if (pnl < 0) stats.losingTrades++;
    statsBySetup.set(setupType, stats);
  }

  return Array.from(statsBySetup.values(), (stats) => ({
    ...stats,
    avgPnL: twoDecimals(stats.totalPnL / stats.totalTrades),
    winRate: twoDecimals((stats.winningTrades / stats.totalTrades) * 100),
    totalPnL: twoDecimals(stats.totalPnL),
  })).sort((a, b) => b.totalPnL - a.totalPnL);
};
