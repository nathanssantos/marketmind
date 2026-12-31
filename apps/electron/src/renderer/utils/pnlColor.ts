export const pnlColor = (pnl: number): string => {
  if (pnl > 0) return 'trading.profit';
  return pnl < 0 ? 'trading.loss' : 'fg.muted';
};
