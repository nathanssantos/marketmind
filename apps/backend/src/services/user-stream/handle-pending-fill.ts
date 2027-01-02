import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { getWebSocketService } from '../websocket';
import { completeOpenedEntry, feeLookupOf, type EntryFillFeeReport } from './complete-opened-entry';
import { addFeeOfFilledOrder, storedFeeOf } from './entry-fill-fee';
import { readOpenFuturesExecution, readPendingEntry } from './entry-order-rows';
import { rememberEntryOfReducingOrder } from './exit-order-memory';
import type { TrackedFill } from './fill-reports';
import { applyTicketProtectionOfFilledAdd } from './filled-add-protection';

export interface PendingFill extends EntryFillFeeReport {
  pendingExecutionId: string;
  fillPrice: number;
  executedQuantity: number;
  quantityToMerge: number;
  quantityToProtect: number;
  trackedFill?: TrackedFill;
  mayBeCountedAlready?: boolean;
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

const openPendingEntry = async (fill: PendingFill, pending: TradeExecution): Promise<string | null> => {
  const [opened] = await db
    .update(tradeExecutions)
    .set({
      status: 'open',
      entryPrice: fill.fillPrice.toString(),
      quantity: Math.min(fill.quantityToProtect, parseFloat(pending.quantity)).toString(),
      entryFee: null,
      commissionAsset: null,
      openedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(tradeExecutions.id, pending.id), eq(tradeExecutions.status, 'pending')))
    .returning();
  if (!opened) return null;

  logger.info(
    { executionId: opened.id, symbol: fill.symbol, orderId: fill.orderId, fillPrice: fill.fillPrice, quantity: opened.quantity },
    '[FuturesUserStream] ✓ Pending LIMIT order FILLED - position opened'
  );

  await storeOrderAsFilled(fill);
  await completeOpenedEntry({ ...fill, execution: opened });
  return opened.id;
};

const mergePendingFill = async (fill: PendingFill, pending: TradeExecution, existingOpen: TradeExecution): Promise<string | null> => {
  const { ctx, walletId, symbol, orderId, fillPrice, executedQuantity, quantityToMerge, quantityToProtect } = fill;
  const restingQuantity = parseFloat(pending.quantity);
  const addedQuantity = Math.min(quantityToProtect, restingQuantity);
  const completesTheEntry = existingOpen.entryOrderId === orderId;

  const merged = await ctx.mergeIntoExistingPosition({
    walletId,
    symbol,
    executionId: existingOpen.id,
    addedQuantity: Math.min(quantityToMerge, restingQuantity),
    addedPrice: fillPrice,
    deleteExecId: pending.id,
    logContext: 'Pyramided via LIMIT order into existing position',
    announcedQuantity: completesTheEntry ? 0 : executedQuantity,
    trackedFill: fill.trackedFill,
    mayBeCountedAlready: fill.mayBeCountedAlready,
  });
  if (!merged) return null;
  await applyTicketProtectionOfFilledAdd({
    ctx,
    walletId,
    positionId: existingOpen.id,
    userId: pending.userId,
    symbol,
    side: pending.side,
    addOrderId: orderId,
    addedQuantity,
    levelsForThePosition: addedQuantity >= executedQuantity ? pending : null,
  });
  if (completesTheEntry) await storeOrderAsFilled(fill);
  return existingOpen.id;
};

export type PendingFillOutcome = 'SETTLED' | 'REDUCES_THE_OTHER_SIDE';

interface OpenedFill {
  executionId: string;
  pending: TradeExecution;
}

const openFill = (fill: PendingFill): Promise<OpenedFill | 'REDUCES_THE_OTHER_SIDE' | null> =>
  fill.ctx.withPyramidLock(fill.walletId, fill.symbol, async () => {
    const pending = await readPendingEntry(fill.pendingExecutionId);
    if (!pending) return null;

    const existingOpen = await readOpenFuturesExecution(fill.walletId, fill.symbol);
    if (!existingOpen) {
      const openedId = await openPendingEntry(fill, pending);
      return openedId ? { executionId: openedId, pending } : null;
    }

    if (existingOpen.side !== pending.side) {
      const deleted = await db
        .delete(tradeExecutions)
        .where(and(eq(tradeExecutions.id, pending.id), eq(tradeExecutions.status, 'pending')))
        .returning({ id: tradeExecutions.id });
      if (deleted.length === 0) return null;
      rememberEntryOfReducingOrder(pending);
      logger.info(
        { executionId: pending.id, symbol: fill.symbol, orderId: fill.orderId, existingSide: existingOpen.side },
        '[FuturesUserStream] Waiting entry filled against the open side — its row was deleted, the fill reduces the position'
      );
      return 'REDUCES_THE_OTHER_SIDE';
    }

    const mergedInto = await mergePendingFill(fill, pending, existingOpen);
    if (mergedInto) return { executionId: mergedInto, pending };

    const stillPending = await readPendingEntry(fill.pendingExecutionId);
    const openedId = stillPending ? await openPendingEntry(fill, stillPending) : null;
    return openedId ? { executionId: openedId, pending } : null;
  });

export const handlePendingFill = async (fill: PendingFill): Promise<PendingFillOutcome> => {
  const opened = await openFill(fill);
  if (opened === 'REDUCES_THE_OTHER_SIDE') return opened;
  if (opened) await addFeeOfFilledOrder(feeLookupOf(fill), opened.executionId, storedFeeOf(opened.pending));
  return 'SETTLED';
};
