import { TIME_MS, type PositionSide } from '@marketmind/types';
import type { TradeExecution } from '../../db/schema';
import { averageOf, percentOf, pnlOf, twoDecimals } from './closed-trades';

interface SideStats {
  trades: number;
  winRate: number;
  netPnL: number;
  avgPnL: number;
}

interface SymbolStats {
  symbol: string;
  trades: number;
  winRate: number;
  netPnL: number;
}

interface TradeCard {
  id: string;
  symbol: string;
  side: string;
  pnl: number;
  pnlPercent: number;
  openedAt: string;
  closedAt: string | null;
  durationHours: number;
}

interface TradeResults {
  winningTrades: number;
  losingTrades: number;
  avgWin: number;
  avgLoss: number;
  profitFactor: number | null;
  largestWin: number;
  largestLoss: number;
  bestTrade: TradeCard | null;
  worstTrade: TradeCard | null;
}

interface TradeStreaks {
  longestWinStreak: number;
  longestLossStreak: number;
}

const heldMs = ({ openedAt, closedAt }: Pick<TradeExecution, 'openedAt' | 'closedAt'>): number =>
  closedAt ? closedAt.getTime() - openedAt.getTime() : 0;

const toCard = (trade: TradeExecution | undefined): TradeCard | null => {
  if (!trade) return null;
  const { id, symbol, side, pnlPercent, openedAt, closedAt } = trade;
  const ms = heldMs(trade);
  return {
    id,
    symbol,
    side,
    pnl: twoDecimals(pnlOf(trade)),
    pnlPercent: twoDecimals(parseFloat(pnlPercent ?? '0')),
    openedAt: openedAt.toISOString(),
    closedAt: closedAt?.toISOString() ?? null,
    durationHours: ms > 0 ? twoDecimals(ms / TIME_MS.HOUR) : 0,
  };
};

const profitFactorOf = (wonAmount: number, lostAmount: number): number | null => {
  if (lostAmount > 0) return wonAmount / lostAmount;
  return wonAmount > 0 ? null : 0;
};

export const summarizeResults = (trades: TradeExecution[]): TradeResults => {
  const winners = trades.filter((trade) => pnlOf(trade) > 0);
  const losers = trades.filter((trade) => pnlOf(trade) < 0);
  const [best] = [...winners].sort((a, b) => pnlOf(b) - pnlOf(a));
  const [worst] = [...losers].sort((a, b) => pnlOf(a) - pnlOf(b));
  const avgWin = averageOf(winners.reduce((sum, trade) => sum + pnlOf(trade), 0), winners.length);
  const avgLoss = averageOf(losers.reduce((sum, trade) => sum + pnlOf(trade), 0), losers.length);

  return {
    winningTrades: winners.length,
    losingTrades: losers.length,
    avgWin,
    avgLoss,
    profitFactor: profitFactorOf(avgWin * winners.length, Math.abs(avgLoss * losers.length)),
    largestWin: best ? pnlOf(best) : 0,
    largestLoss: worst ? pnlOf(worst) : 0,
    bestTrade: toCard(best),
    worstTrade: toCard(worst),
  };
};

const byCloseTime = (trades: TradeExecution[]): TradeExecution[] =>
  trades
    .flatMap((trade) => (trade.closedAt ? [{ trade, closedAt: trade.closedAt.getTime() }] : []))
    .sort((a, b) => a.closedAt - b.closedAt)
    .map(({ trade }) => trade);

export const findStreaks = (trades: TradeExecution[]): TradeStreaks => {
  const longest: TradeStreaks = { longestWinStreak: 0, longestLossStreak: 0 };
  let wins = 0;
  let losses = 0;
  for (const trade of byCloseTime(trades)) {
    const pnl = pnlOf(trade);
    wins = pnl > 0 ? wins + 1 : 0;
    losses = pnl < 0 ? losses + 1 : 0;
    longest.longestWinStreak = Math.max(longest.longestWinStreak, wins);
    longest.longestLossStreak = Math.max(longest.longestLossStreak, losses);
  }
  return longest;
};

export const averageHoldHours = (trades: TradeExecution[]): number => {
  const holds = byCloseTime(trades).map(heldMs).filter((ms) => ms > 0);
  return averageOf(holds.reduce((sum, ms) => sum + ms, 0), holds.length) / TIME_MS.HOUR;
};

export const summarizeSide = (trades: TradeExecution[], side: PositionSide): SideStats | null => {
  const results = trades.filter((trade) => trade.side === side).map(pnlOf);
  if (results.length === 0) return null;
  const netPnl = results.reduce((sum, pnl) => sum + pnl, 0);
  return {
    trades: results.length,
    winRate: twoDecimals(percentOf(results.filter((pnl) => pnl > 0).length, results.length)),
    netPnL: twoDecimals(netPnl),
    avgPnL: twoDecimals(netPnl / results.length),
  };
};

export const summarizeSymbols = (trades: TradeExecution[]): SymbolStats[] => {
  const totals = new Map<string, { trades: number; wins: number; netPnl: number }>();
  for (const trade of trades) {
    const pnl = pnlOf(trade);
    const total = totals.get(trade.symbol) ?? { trades: 0, wins: 0, netPnl: 0 };
    total.trades++;
    total.netPnl += pnl;
    if (pnl > 0) total.wins++;
    totals.set(trade.symbol, total);
  }
  return Array.from(totals, ([symbol, total]) => ({
    symbol,
    trades: total.trades,
    winRate: twoDecimals(percentOf(total.wins, total.trades)),
    netPnL: twoDecimals(total.netPnl),
  })).sort((a, b) => Math.abs(b.netPnL) - Math.abs(a.netPnL));
};
