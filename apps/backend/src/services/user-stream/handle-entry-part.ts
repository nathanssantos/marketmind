import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { logger } from '../logger';
import { getWebSocketService } from '../websocket';
import { completeOpenedEntry, countEntryFillFee, type EntryFillFeeReport } from './complete-opened-entry';
import { quantityNotOpenedYet, readOpenFuturesExecution, readPendingEntry, roundQuantity } from './entry-order-rows';
import { applyTicketProtectionOfFilledAdd } from './filled-add-protection';

export interface EntryPart extends EntryFillFeeReport {
  pendingExecutionId: string;
  orderQuantity: number;
  executedQuantity: number;
  averagePrice: number;
  lastFilledPrice: number;
}

interface PartToOpen {
  quantity: number;
  price: number;
  stillResting: string;
}

const updatePendingEntry = async (
  database: Pick<typeof db, 'update'>,
  executionId: string,
  changes: Partial<TradeExecution>
): Promise<void> => {
  await database
    .update(tradeExecutions)
    .set({ ...changes, updatedAt: new Date() })
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'pending')));
};

const emitStillResting = (walletId: string, pending: TradeExecution, stillResting: string): void => {
  getWebSocketService()?.emitPositionUpdate(walletId, { ...pending, quantity: stillResting });
};

const openExecutionOfPart = async (
  part: EntryPart,
  pending: TradeExecution,
  { quantity, price, stillResting }: PartToOpen
): Promise<number> => {
  const now = new Date();
  const opened = await db.transaction(async (transaction) => {
    await updatePendingEntry(transaction, pending.id, { quantity: stillResting });
    const [inserted] = await transaction
      .insert(tradeExecutions)
      .values({
        ...pending,
        id: generateEntityId(),
        status: 'open',
        entryPrice: price.toString(),
        quantity: quantity.toString(),
        entryFee: null,
        openedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return inserted;
  });
  emitStillResting(part.walletId, pending, stillResting);
  return completeOpenedEntry({ ...part, execution: opened!, feeCountedBefore: pending.entryFee });
};

const growExecutionByPart = async (
  part: EntryPart,
  pending: TradeExecution,
  existingOpen: TradeExecution,
  { quantity, price, stillResting }: PartToOpen
): Promise<number> => {
  const { ctx, walletId, symbol, orderId } = part;
  await updatePendingEntry(db, pending.id, { quantity: stillResting });
  emitStillResting(walletId, pending, stillResting);
  await ctx.mergeIntoExistingPosition(
    walletId,
    symbol,
    existingOpen.id,
    quantity,
    price,
    undefined,
    'Part of a resting LIMIT order merged into the open position',
    { announcedQuantity: 0 },
  );
  await applyTicketProtectionOfFilledAdd({
    ctx,
    walletId,
    positionId: existingOpen.id,
    userId: pending.userId,
    symbol,
    side: pending.side,
    addOrderId: orderId,
    addedQuantity: quantity,
  });
  return countEntryFillFee(part, existingOpen.id, pending.entryFee);
};

export const handleEntryPart = (part: EntryPart): Promise<void> =>
  part.ctx.withPyramidLock(part.walletId, part.symbol, async () => {
    const { walletId, symbol, orderId, orderQuantity, executedQuantity, averagePrice, lastFilledPrice } = part;
    const pending = await readPendingEntry(part.pendingExecutionId);
    if (!pending) return;

    const restingQuantity = parseFloat(pending.quantity);
    const quantity = quantityNotOpenedYet({ orderQuantity, executedQuantity, restingQuantity });
    if (quantity === 0) return;

    const partToOpen: PartToOpen = {
      quantity,
      price: quantity === executedQuantity ? averagePrice : lastFilledPrice,
      stillResting: roundQuantity(orderQuantity - executedQuantity).toString(),
    };
    const existingOpen = await readOpenFuturesExecution(walletId, symbol);
    if (existingOpen && existingOpen.side !== pending.side) {
      await updatePendingEntry(db, pending.id, { quantity: partToOpen.stillResting });
      emitStillResting(walletId, pending, partToOpen.stillResting);
      return;
    }

    const feeCounted = existingOpen
      ? await growExecutionByPart(part, pending, existingOpen, partToOpen)
      : await openExecutionOfPart(part, pending, partToOpen);
    await updatePendingEntry(db, pending.id, { entryFee: feeCounted.toString() });

    logger.info(
      { executionId: pending.id, symbol, orderId, quantity, executedQuantity, orderQuantity },
      '[FuturesUserStream] Part of a resting entry order opened, the pending row holds what still rests'
    );
  });
