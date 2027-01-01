import { and, eq, ne } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { getWebSocketService } from '../websocket';
import { readPendingEntry } from './entry-order-rows';
import { rememberEntryOfReducingOrder } from './exit-order-memory';
import { applyTicketProtectionOfFilledAdd } from './filled-add-protection';
import { placeProtectionOfOpenedEntry } from './opened-entry-protection';
import { confirmSizeLater } from './size-to-confirm';
import type { UserStreamContext } from './types';

export interface TriggeredEntry {
  ctx: UserStreamContext;
  walletId: string;
  symbol: string;
  algoId: string;
  pendingExecutionId: string;
}

const stillPending = (executionId: string) => and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'pending'));

const readOtherOpenExecutions = ({ walletId, symbol, pendingExecutionId }: TriggeredEntry): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.marketType, 'FUTURES'),
        ne(tradeExecutions.id, pendingExecutionId)
      )
    );

const deletePendingEntry = async (executionId: string, database: Pick<typeof db, 'delete'> = db): Promise<boolean> => {
  const deleted = await database.delete(tradeExecutions).where(stillPending(executionId)).returning({ id: tradeExecutions.id });
  return deleted.length > 0;
};

const emitCurrentRow = async (walletId: string, executionId: string): Promise<void> => {
  const wsService = getWebSocketService();
  if (!wsService) return;
  const [current] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (current) wsService.emitPositionUpdate(walletId, current);
};

type AddOutcome = 'ADDED' | 'POSITION_CLOSED' | 'NOT_PENDING';

const replacePendingRowByAdd = (pendingExecutionId: string, openExecutionId: string): Promise<AddOutcome> =>
  db.transaction(async (transaction) => {
    const [position] = await transaction
      .select({ status: tradeExecutions.status })
      .from(tradeExecutions)
      .where(eq(tradeExecutions.id, openExecutionId))
      .for('update');
    if (position?.status !== 'open') return 'POSITION_CLOSED';
    return (await deletePendingEntry(pendingExecutionId, transaction)) ? 'ADDED' : 'NOT_PENDING';
  });

const addToOpenExecution = async (
  entry: TriggeredEntry,
  pending: TradeExecution,
  [existingOpen, ...otherEntriesOnSide]: [TradeExecution, ...TradeExecution[]]
): Promise<AddOutcome> => {
  const { ctx, walletId, symbol, algoId } = entry;
  const sizeStored = await ctx.syncPositionFromExchange(walletId, symbol, existingOpen.id, 'Synced after algo pyramid trigger');
  const outcome = await replacePendingRowByAdd(pending.id, existingOpen.id);
  if (outcome !== 'ADDED') return outcome;

  if (!sizeStored && otherEntriesOnSide.length === 0) {
    confirmSizeLater({
      ctx,
      walletId,
      symbol,
      executionId: existingOpen.id,
      storedQuantity: parseFloat(existingOpen.quantity),
      addedQuantity: parseFloat(pending.quantity),
    });
  }
  await emitCurrentRow(walletId, existingOpen.id);
  await applyTicketProtectionOfFilledAdd({
    ctx,
    walletId,
    positionId: existingOpen.id,
    userId: pending.userId,
    symbol,
    side: pending.side,
    addOrderId: algoId,
    addedQuantity: parseFloat(pending.quantity),
    levelsForThePosition: pending,
  });
  return outcome;
};

const openEntry = async (entry: TriggeredEntry, pending: TradeExecution): Promise<void> => {
  const { ctx, walletId, symbol, algoId } = entry;
  const [opened] = await db
    .update(tradeExecutions)
    .set({ status: 'open', openedAt: new Date(), updatedAt: new Date() })
    .where(stillPending(pending.id))
    .returning({ id: tradeExecutions.id });
  if (!opened) return;

  logger.info({ executionId: pending.id, algoId, symbol }, '[FuturesUserStream] Algo entry order TRIGGERED — pending execution activated');

  await ctx.syncPositionFromExchange(walletId, symbol, pending.id, 'Synced fill price after algo activation', { protectionResize: 'NEVER' });
  const [filled] = await db.select({ quantity: tradeExecutions.quantity }).from(tradeExecutions).where(eq(tradeExecutions.id, pending.id)).limit(1);
  await placeProtectionOfOpenedEntry({
    ctx,
    walletId,
    executionId: pending.id,
    entryOrderId: algoId,
    entryQuantity: parseFloat(filled?.quantity ?? pending.quantity),
  });
  await emitCurrentRow(walletId, pending.id);
};

export const handleTriggeredEntry = (entry: TriggeredEntry): Promise<void> =>
  entry.ctx.withPyramidLock(entry.walletId, entry.symbol, async () => {
    const { ctx, walletId, symbol, algoId, pendingExecutionId } = entry;
    const pending = await readPendingEntry(pendingExecutionId);
    if (!pending) return;

    const openExecutions = await readOtherOpenExecutions(entry);
    const [existingOpen, ...otherEntriesOnSide] = openExecutions.filter((execution) => execution.side === pending.side);
    const [opposite] = openExecutions;

    if (opposite && !existingOpen) {
      if (!(await deletePendingEntry(pending.id))) return;
      rememberEntryOfReducingOrder(pending);
      logger.info(
        { executionId: pending.id, algoId, symbol, existingSide: opposite.side },
        '[FuturesUserStream] Reduce algo order triggered — deleted pending execution, close handled via ORDER_TRADE_UPDATE'
      );
      return;
    }

    ctx.recentAlgoEntrySymbols.set(`${walletId}:${symbol}`, Date.now());
    const outcome = existingOpen ? await addToOpenExecution(entry, pending, [existingOpen, ...otherEntriesOnSide]) : 'POSITION_CLOSED';
    if (outcome === 'POSITION_CLOSED') await openEntry(entry, pending);
  });
