import { writeSync } from 'fs';

export const log = (...args: unknown[]): void => {
  const msg = `${args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')  }\n`;
  writeSync(1, msg);
};

export const fmt = (num: number, decimals = 2): string => num.toFixed(decimals);
export const pct = (num: number): string => `${num >= 0 ? '+' : ''}${fmt(num)}%`;

export const formatEta = (ms: number): string => {
  if (ms <= 0) return '0m';
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
};

export interface DirectionMetrics {
  trades: number;
  winRate: number;
  pnlPercent: number;
  avgTradePercent: number;
}

export const splitByDirection = (trades: { side: string; pnlPercent?: number }[]): { long: DirectionMetrics; short: DirectionMetrics } => {
  const longTrades = trades.filter(t => t.side === 'LONG');
  const shortTrades = trades.filter(t => t.side === 'SHORT');

  const longWins = longTrades.filter(t => (t.pnlPercent ?? 0) > 0).length;
  const shortWins = shortTrades.filter(t => (t.pnlPercent ?? 0) > 0).length;

  const longPnl = longTrades.reduce((sum, t) => sum + (t.pnlPercent ?? 0), 0);
  const shortPnl = shortTrades.reduce((sum, t) => sum + (t.pnlPercent ?? 0), 0);

  return {
    long: {
      trades: longTrades.length,
      winRate: longTrades.length > 0 ? (longWins / longTrades.length) * 100 : 0,
      pnlPercent: longPnl,
      avgTradePercent: longTrades.length > 0 ? longPnl / longTrades.length : 0,
    },
    short: {
      trades: shortTrades.length,
      winRate: shortTrades.length > 0 ? (shortWins / shortTrades.length) * 100 : 0,
      pnlPercent: shortPnl,
      avgTradePercent: shortTrades.length > 0 ? shortPnl / shortTrades.length : 0,
    },
  };
};
