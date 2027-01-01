import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { logger } from '../../logging/logger';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { completeOpenedEntry, feeLookupOf, type EntryFillFeeReport } from './complete-opened-entry';
import { bookFilledOrderFee, readFeeToBook, storedFeeOf, type CountedFee } from './entry-fill-fee';
import { quantityNotOpenedYet, readOpenFuturesExecution, readPendingEntry, withoutFloatNoise } from './entry-order-rows';
import type { TrackedFill } from './fill-reports';
import { applyTicketProtectionOfFilledAdd } from './filled-add-protection';

export interface EntryPart extends EntryFillFeeReport {
  pendingExecutionId: string;
  orderQuantity: number;
  executedQuantity: number;
  averagePrice: number;
  lastFilledPrice: number;
  trackedFill?: TrackedFill;
  mayBeCountedAlready?: boolean;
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
): Promise<TradeExecution | undefined> => {
  const [stored] = await database
    .update(tradeExecutions)
    .set({ ...changes, updatedAt: new Date() })
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'pending')))
    .returning();
  return stored;
};

const storeAndShowPendingEntry = async (executionId: string, changes: Partial<TradeExecution>): Promise<void> => {
  const stored = await updatePendingEntry(db, executionId, changes);
  if (stored) broadcastStoredExecution(stored);
};

const openExecutionOfPart = async (
  part: EntryPart,
  pending: TradeExecution,
  { quantity, price, stillResting }: PartToOpen
): Promise<string> => {
  const now = new Date();
  const { resting, opened } = await db.transaction(async (transaction) => {
    const resting = await updatePendingEntry(transaction, pending.id, { quantity: stillResting });
    const [opened] = await transaction
      .insert(tradeExecutions)
      .values({
        ...pending,
        id: generateEntityId(),
        status: 'open',
        entryPrice: price.toString(),
        quantity: quantity.toString(),
        entryFee: null,
        commissionAsset: null,
        openedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!opened) throw new Error('The part of the entry was not stored');
    return { resting, opened };
  });
  if (resting) broadcastStoredExecution(resting);
  await completeOpenedEntry({ ...part, execution: opened });
  return opened.id;
};

const growExecutionByPart = async (
  part: EntryPart,
  pending: TradeExecution,
  existingOpen: TradeExecution,
  { quantity, price, stillResting }: PartToOpen
): Promise<string> => {
  const { ctx, walletId, symbol, orderId } = part;
  await storeAndShowPendingEntry(pending.id, { quantity: stillResting });
  const merged = await ctx.mergeIntoExistingPosition({
    walletId,
    symbol,
    executionId: existingOpen.id,
    addedQuantity: quantity,
    addedPrice: price,
    logContext: 'Part of a resting LIMIT order merged into the open position',
    announcedQuantity: 0,
    trackedFill: part.trackedFill,
    mayBeCountedAlready: part.mayBeCountedAlready,
  });
  if (!merged) return openExecutionOfPart(part, pending, { quantity, price, stillResting });

  await applyTicketProtectionOfFilledAdd({
    ctx,
    walletId,
    positionId: existingOpen.id,
    userId: pending.userId,
    symbol,
    side: pending.side,
    addOrderId: orderId,
    addedQuantity: quantity,
    levelsForThePosition: quantity === part.executedQuantity ? pending : null,
  });
  return existingOpen.id;
};

const openPart = (part: EntryPart): Promise<{ executionId: string; pending: TradeExecution } | null> =>
  part.ctx.withPyramidLock(part.walletId, part.symbol, async () => {
    const { walletId, symbol, orderId, orderQuantity, executedQuantity, averagePrice, lastFilledPrice } = part;
    const pending = await readPendingEntry(part.pendingExecutionId);
    if (!pending) return null;

    const restingQuantity = parseFloat(pending.quantity);
    const quantity = quantityNotOpenedYet({ orderQuantity, executedQuantity, restingQuantity });
    if (quantity === 0) return null;

    const partToOpen: PartToOpen = {
      quantity,
      price: quantity === executedQuantity ? averagePrice : lastFilledPrice,
      stillResting: withoutFloatNoise(orderQuantity - executedQuantity).toString(),
    };
    const existingOpen = await readOpenFuturesExecution(walletId, symbol);
    if (existingOpen && existingOpen.side !== pending.side) {
      await storeAndShowPendingEntry(pending.id, { quantity: partToOpen.stillResting });
      return null;
    }

    const executionId = existingOpen
      ? await growExecutionByPart(part, pending, existingOpen, partToOpen)
      : await openExecutionOfPart(part, pending, partToOpen);

    logger.info(
      { executionId: pending.id, symbol, orderId, quantity, executedQuantity, orderQuantity },
      '[FuturesUserStream] Part of a resting entry order opened, the pending row holds what still rests'
    );
    return { executionId, pending };
  });

const warnWhenCancelledBeforeItsFee = async ({ pendingExecutionId, orderId }: EntryPart, { amount, asset }: CountedFee): Promise<void> => {
  const [cancelled] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, pendingExecutionId), eq(tradeExecutions.status, 'cancelled')))
    .limit(1);
  if (!cancelled) return;
  logger.warn(
    { executionId: pendingExecutionId, orderId, feeAmount: amount, feeAsset: asset },
    '[FuturesUserStream] Fee of a part left out of the entry fee: its pending entry was cancelled while the fee was read'
  );
};

const countFeeOfPart = async (part: EntryPart, executionId: string, pendingAsOpened: TradeExecution): Promise<void> => {
  const { ctx, walletId, symbol, orderId, pendingExecutionId } = part;
  const feeToBook = await readFeeToBook(feeLookupOf(part), executionId, storedFeeOf(pendingAsOpened));
  await ctx.withPyramidLock(walletId, symbol, async () => {
    const pending = await readPendingEntry(pendingExecutionId);
    if (pending?.entryOrderId !== orderId) {
      await warnWhenCancelledBeforeItsFee(part, feeToBook.fee);
      return;
    }
    const { amount, asset } = await bookFilledOrderFee({ executionId, counted: storedFeeOf(pending), ...feeToBook });
    await storeAndShowPendingEntry(pending.id, { entryFee: amount.toString(), commissionAsset: asset });
  });
};

const openAndCountPart = async (part: EntryPart): Promise<void> => {
  const opened = await openPart(part);
  if (opened) await countFeeOfPart(part, opened.executionId, opened.pending);
};

const partsUnderWay = new Map<Promise<void>, string>();

export const handleEntryPart = async (part: EntryPart): Promise<void> => {
  const work = openAndCountPart(part);
  partsUnderWay.set(work, part.pendingExecutionId);
  try {
    await work;
  } finally {
    partsUnderWay.delete(work);
  }
};

export const waitForPartsUnderWay = async (pendingExecutionId: string): Promise<void> => {
  const parts = [...partsUnderWay].filter(([, executionId]) => executionId === pendingExecutionId);
  await Promise.allSettled(parts.map(([work]) => work));
};
