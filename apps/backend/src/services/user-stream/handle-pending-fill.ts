import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger } from '../logger';
import { getWebSocketService } from '../websocket';
import { completeOpenedEntry, countEntryFillFee, type EntryFillFeeReport } from './complete-opened-entry';
import { readOpenFuturesExecution, readPendingEntry } from './entry-order-rows';
import { applyTicketProtectionOfFilledAdd } from './filled-add-protection';

export interface PendingFill extends EntryFillFeeReport {
  pendingExecutionId: string;
  fillPrice: number;
  executedQuantity: number;
  quantityToMerge: number;
  quantityToProtect: number;
}

const storeOrderAsFilled = async (fill: PendingFill): Promise<void> => {
  const { walletId, symbol, orderId, fillPrice, executedQuantity } = fill;
  const executedQty = executedQuantity.toString();

  await db
    .update(orders)
    .set({ status: 'FILLED', executedQty, updateTime: Date.now() })
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, orderId)));

  getWebSocketService()?.emitOrderUpdate(walletId, { orderId, symbol, status: 'FILLED', executedQty, avgPrice: fillPrice.toString() });
};

const openPendingEntry = async (fill: PendingFill, pending: TradeExecution): Promise<void> => {
  const [opened] = await db
    .update(tradeExecutions)
    .set({
      status: 'open',
      entryPrice: fill.fillPrice.toString(),
      quantity: Math.min(fill.quantityToProtect, parseFloat(pending.quantity)).toString(),
      entryFee: null,
      openedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(tradeExecutions.id, pending.id), eq(tradeExecutions.status, 'pending')))
    .returning();
  if (!opened) return;

  logger.info(
    { executionId: opened.id, symbol: fill.symbol, orderId: fill.orderId, fillPrice: fill.fillPrice, quantity: opened.quantity },
    '[FuturesUserStream] ✓ Pending LIMIT order FILLED - position opened'
  );

  await storeOrderAsFilled(fill);
  await completeOpenedEntry({ ...fill, execution: opened, feeCountedBefore: pending.entryFee });
};

const mergePendingFill = async (fill: PendingFill, pending: TradeExecution, existingOpen: TradeExecution): Promise<void> => {
  const { ctx, walletId, symbol, orderId, fillPrice, executedQuantity, quantityToMerge, quantityToProtect } = fill;
  const restingQuantity = parseFloat(pending.quantity);
  const completesTheEntry = existingOpen.entryOrderId === orderId;

  await ctx.mergeIntoExistingPosition(
    walletId,
    symbol,
    existingOpen.id,
    Math.min(quantityToMerge, restingQuantity),
    fillPrice,
    pending.id,
    'Pyramided via LIMIT order into existing position',
    { announcedQuantity: completesTheEntry ? 0 : executedQuantity },
  );
  await applyTicketProtectionOfFilledAdd({
    ctx,
    walletId,
    positionId: existingOpen.id,
    userId: pending.userId,
    symbol,
    side: pending.side,
    addOrderId: orderId,
    addedQuantity: Math.min(quantityToProtect, restingQuantity),
  });
  if (completesTheEntry) await storeOrderAsFilled(fill);
  await countEntryFillFee(fill, existingOpen.id, pending.entryFee);
};

export const handlePendingFill = (fill: PendingFill): Promise<void> =>
  fill.ctx.withPyramidLock(fill.walletId, fill.symbol, async () => {
    const pending = await readPendingEntry(fill.pendingExecutionId);
    if (!pending) return;

    const existingOpen = await readOpenFuturesExecution(fill.walletId, fill.symbol);
    if (!existingOpen) {
      await openPendingEntry(fill, pending);
      return;
    }

    if (existingOpen.side !== pending.side) {
      await db.delete(tradeExecutions).where(eq(tradeExecutions.id, pending.id));
      logger.info(
        { executionId: pending.id, symbol: fill.symbol, orderId: fill.orderId, existingSide: existingOpen.side },
        '[FuturesUserStream] Reduce order filled — deleted pending execution, close handled via rp path'
      );
      return;
    }

    await mergePendingFill(fill, pending, existingOpen);
  });
