import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { getWebSocketService } from '../websocket';
import type { EntryFillFeeReport } from './complete-opened-entry';
import { handleEntryPart, waitForPartsUnderWay } from './handle-entry-part';
import { handlePendingFill } from './handle-pending-fill';

export interface EndedEntryOrder extends Omit<EntryFillFeeReport, 'filledAt'> {
  orderQuantity: number;
  executedQuantity: number;
  averagePrice: number;
}

const pendingEntryOf = (walletId: string, orderId: string) =>
  and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'pending'), eq(tradeExecutions.entryOrderId, orderId));

const cancelPendingEntry = ({ ctx, walletId, symbol, orderId }: EndedEntryOrder): Promise<TradeExecution[]> =>
  ctx.withPyramidLock(walletId, symbol, () =>
    db
      .update(tradeExecutions)
      .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
      .where(pendingEntryOf(walletId, orderId))
      .returning()
  );

const readPendingEntryOfOrder = async ({ walletId, orderId }: Pick<EndedEntryOrder, 'walletId' | 'orderId'>): Promise<TradeExecution | undefined> => {
  const [pending] = await db.select().from(tradeExecutions).where(pendingEntryOf(walletId, orderId)).limit(1);
  return pending;
};

const openWhatWasExecuted = async (order: EndedEntryOrder, pendingExecutionId: string): Promise<void> => {
  const { orderQuantity, executedQuantity, averagePrice } = order;
  if (executedQuantity === 0) return;
  if (executedQuantity < orderQuantity) {
    await handleEntryPart({ ...order, filledAt: Date.now(), pendingExecutionId, lastFilledPrice: averagePrice, mayBeCountedAlready: true });
    return;
  }
  await handlePendingFill({
    ...order,
    filledAt: Date.now(),
    pendingExecutionId,
    fillPrice: averagePrice,
    quantityToMerge: executedQuantity,
    quantityToProtect: executedQuantity,
    mayBeCountedAlready: true,
  });
};

export const hasPendingEntry = async (walletId: string, orderId: string): Promise<boolean> =>
  !!(await readPendingEntryOfOrder({ walletId, orderId }));

export const handleEndedEntryOrder = async (order: EndedEntryOrder): Promise<void> => {
  const { walletId, orderId } = order;
  const pending = await readPendingEntryOfOrder(order);
  if (pending) await openWhatWasExecuted(order, pending.id);
  if (order.executedQuantity >= order.orderQuantity) return;

  if (pending) await waitForPartsUnderWay(pending.id);
  const cancelledEntries = pending ? await cancelPendingEntry(order) : [];

  const wsService = getWebSocketService();
  if (!wsService) return;
  wsService.emitOrderCancelled(walletId, orderId);
  for (const entry of cancelledEntries) {
    wsService.emitOrderUpdate(walletId, { id: entry.id, status: 'cancelled' });
    wsService.emitPositionUpdate(walletId, entry);
  }
};
