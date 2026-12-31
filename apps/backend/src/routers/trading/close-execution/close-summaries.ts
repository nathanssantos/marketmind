import type { MarketType } from '@marketmind/types';
import type { TradeExecution } from '../../../db/schema';
import type { TradesClosedFromExchangeExit } from '../../../services/position-sync/position-already-closed';
import type { CloseTotals } from '../../../services/trading/close-in-full';

interface CloseSummary {
  pnl: string;
  grossPnl: string;
  fees: string;
  pnlPercent: string;
  exitPrice: string;
}

export interface ClosedExecution extends CloseSummary {
  exitOrderId: string | null;
  leverage?: number;
  marketType?: MarketType | null;
  cancelled?: boolean;
  walletId: string;
  openExecutions: TradeExecution[];
}

export const summarizeExits = (trades: TradesClosedFromExchangeExit['trades']): CloseSummary => {
  const pnl = trades.reduce((sum, { exit }) => sum + exit.pnl, 0);
  const fees = trades.reduce((sum, { exit }) => sum + exit.totalFees, 0);
  const margin = trades.reduce(
    (sum, { execution }) => sum + (parseFloat(execution.entryPrice) * parseFloat(execution.quantity)) / (execution.leverage ?? 1), 0,
  );
  return {
    pnl: pnl.toString(),
    grossPnl: (pnl + fees).toString(),
    fees: fees.toString(),
    pnlPercent: (margin > 0 ? (pnl / margin) * 100 : 0).toFixed(2),
    exitPrice: (trades[0]?.exit.exitPrice ?? 0).toString(),
  };
};

export const summarizeCloseInParts = ({ exitPrice, grossPnl, fees, margin }: CloseTotals): CloseSummary => ({
  pnl: (grossPnl - fees).toString(),
  grossPnl: grossPnl.toString(),
  fees: fees.toString(),
  pnlPercent: (margin > 0 ? ((grossPnl - fees) / margin) * 100 : 0).toFixed(2),
  exitPrice: exitPrice.toString(),
});

export const summarizeSpotClose = ({ pnl, fees, pnlPercent, exitPrice, exitOrderId }: TradeExecution): CloseSummary & Pick<ClosedExecution, 'exitOrderId' | 'leverage'> => ({
  pnl: pnl ?? '0',
  grossPnl: (parseFloat(pnl ?? '0') + parseFloat(fees ?? '0')).toString(),
  fees: fees ?? '0',
  pnlPercent: parseFloat(pnlPercent ?? '0').toFixed(2),
  exitPrice: exitPrice ?? '0',
  exitOrderId,
  leverage: 1,
});
