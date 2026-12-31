import type { TradeExecution } from '../../db/schema';
import { getWebSocketService } from '../websocket';
import type { FeeReconciliationResult } from './fee-reconciliation';
import type { AutomaticExitReason } from './types';

const TITLE_OF_REASON: Record<Exclude<AutomaticExitReason, 'STOP_LOSS'>, string> = {
  TAKE_PROFIT: 'Take Profit',
  EXIT_SIGNAL: 'Strategy exit',
  MAX_BARS: 'Time limit reached',
};

const titleOf = (reason: AutomaticExitReason, isProfit: boolean): string => {
  if (reason !== 'STOP_LOSS') return TITLE_OF_REASON[reason];
  return isProfit ? '✓ Stop Loss (Profit)' : '✗ Stop Loss';
};

export const notifyAutomaticExit = (
  { id: executionId, walletId, symbol, side, entryPrice }: TradeExecution,
  reason: AutomaticExitReason,
  { actualExitPrice, actualPnl, actualPnlPercent }: FeeReconciliationResult,
): void => {
  const wsService = getWebSocketService();
  if (!wsService) return;

  const isProfit = actualPnl > 0;
  const sideLabel = side === 'LONG' ? 'Long' : 'Short';
  const pnlSign = actualPnl >= 0 ? '+' : '';

  wsService.emitTradeNotification(walletId, {
    type: 'POSITION_CLOSED',
    title: titleOf(reason, isProfit),
    body: `${sideLabel} ${symbol}: ${pnlSign}$${actualPnl.toFixed(2)} (${pnlSign}${actualPnlPercent.toFixed(2)}%)`,
    urgency: isProfit ? 'normal' : 'critical',
    data: {
      executionId,
      symbol,
      side,
      entryPrice: parseFloat(entryPrice).toString(),
      exitPrice: actualExitPrice.toString(),
      pnl: actualPnl.toString(),
      pnlPercent: actualPnlPercent.toString(),
      exitReason: reason,
    },
  });
};
