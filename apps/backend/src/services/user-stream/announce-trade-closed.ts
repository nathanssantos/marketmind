import type { TradeExecution } from '../../db/schema';
import { emitPositionClosedEvents } from '../wallets/wallet-broadcast';
import { getWebSocketService } from '../websocket';
import { emitPositionClosedToast, type PositionCloseToastInput } from './emit-position-toast';

interface ClosedTrade extends Pick<PositionCloseToastInput, 'exitPrice' | 'pnl' | 'pnlPercent' | 'exitReason' | 'source'> {
  walletId: string;
  execution: TradeExecution;
}

export const announceTradeClosed = ({ walletId, execution, source, ...exit }: ClosedTrade): void => {
  const { id: executionId, symbol, side } = execution;
  emitPositionClosedEvents({ walletId, execution, ...exit });

  const webSocket = getWebSocketService();
  if (webSocket) emitPositionClosedToast(webSocket, walletId, { executionId, symbol, side, ...exit, ...(source ? { source } : {}) });
};
