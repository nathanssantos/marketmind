import { and, eq } from 'drizzle-orm';
import { orders } from '../../../db/schema';
import { logger } from '../../../logging/logger';
import { isPaperWallet } from '../../../services/binance/binance-client';
import { listOpenExecutions } from '../../../services/executions/open-executions';
import { emitPositionClosedEvents } from '../../../services/wallets/wallet-broadcast';
import type { ClosedExecution } from './close-summaries';
import { cancelOrdersOfPendingExecution, cancelRowStillHoldingItsOrder, isSettledByItsOrder } from './pending-execution';
import type { CloseRequest } from './trades-to-close';

const cancelStoredPaperOrder = async ({ db, execution }: CloseRequest): Promise<void> => {
  if (!execution.entryOrderId) return;
  await db
    .update(orders)
    .set({ status: 'CANCELED', updateTime: Date.now() })
    .where(and(eq(orders.walletId, execution.walletId), eq(orders.orderId, execution.entryOrderId), eq(orders.status, 'NEW')));
};

export const cancelPendingEntry = async (request: CloseRequest): Promise<ClosedExecution> => {
  const { db, userId, wallet, execution } = request;
  const { id, walletId, symbol, entryOrderId, stopLossOrderId, takeProfitOrderId, marketType } = execution;
  logger.info(
    { executionId: id, symbol, entryOrderId, stopLossOrderId, takeProfitOrderId, marketType },
    'Cancelling pending execution and associated orders',
  );

  await (isPaperWallet(wallet) ? cancelStoredPaperOrder(request) : cancelOrdersOfPendingExecution(execution, wallet));

  if (!(await isSettledByItsOrder(execution, wallet))) {
    await cancelRowStillHoldingItsOrder(execution, { closedAt: new Date() });
    emitPositionClosedEvents({
      walletId,
      execution,
      exitPrice: parseFloat(execution.entryPrice),
      pnl: 0,
      pnlPercent: 0,
      exitReason: 'MANUAL_CANCEL',
    });
  }

  return {
    pnl: '0',
    grossPnl: '0',
    fees: '0',
    pnlPercent: '0.00',
    exitOrderId: null,
    exitPrice: '0',
    cancelled: true,
    walletId,
    openExecutions: await listOpenExecutions(db, { walletId, userId }),
  };
};
