import { and, eq, ne } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import { getPosition } from '../binance/binance-futures-client';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { getWebSocketService } from '../websocket';
import { emitPositionPyramidedToast } from './emit-position-toast';
import { mergeSizes, type PositionSize } from './merged-size';
import { confirmSizeLater } from './size-to-confirm';
import type { PositionMergeOptions, UserStreamContext } from './types';

export interface PositionMerge extends PositionMergeOptions {
  walletId: string;
  symbol: string;
  executionId: string;
  addedQuantity: number;
  addedPrice: number;
  deleteExecId?: string;
  logContext?: string;
}

interface ReportedPosition {
  size: PositionSize | null;
  liquidationPrice?: string;
}

interface MergedEntry extends PositionSize {
  isConfirmed: boolean;
  storedQuantity: number;
  stored: TradeExecution;
}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const NOTHING_REPORTED: ReportedPosition = { size: null };

const readReportedPosition = async (ctx: UserStreamContext, { walletId, symbol, executionId }: PositionMerge): Promise<ReportedPosition> => {
  const connection = ctx.connections.get(walletId);
  if (!connection) return NOTHING_REPORTED;

  try {
    const position = await withinReadLimit(getPosition(connection.apiClient, symbol));
    if (!position) return NOTHING_REPORTED;

    const liquidationPrice = parseFloat(position.liquidationPrice);
    const quantity = Math.abs(parseFloat(position.positionAmt || '0'));
    const entryPrice = parseFloat(position.entryPrice || '0');
    return {
      size: quantity > 0 && entryPrice > 0 ? { quantity, entryPrice } : null,
      ...(Number.isFinite(liquidationPrice) && { liquidationPrice: liquidationPrice.toString() }),
    };
  } catch (error) {
    logger.warn({ executionId, symbol, error: serializeError(error) }, '[FuturesUserStream] Position not read during a merge');
    return NOTHING_REPORTED;
  }
};

const deletePendingEntry = async (transaction: Transaction, executionId: string): Promise<boolean> => {
  const deleted = await transaction
    .delete(tradeExecutions)
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'pending')))
    .returning({ id: tradeExecutions.id });
  return deleted.length > 0;
};

const isTheOnlyEntry = async (transaction: Transaction, { walletId, symbol }: PositionMerge, current: TradeExecution): Promise<boolean> => {
  const otherEntries = await transaction.select({ id: tradeExecutions.id }).from(tradeExecutions).where(
    and(
      eq(tradeExecutions.walletId, walletId),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.side, current.side),
      eq(tradeExecutions.status, 'open'),
      eq(tradeExecutions.marketType, 'FUTURES'),
      ne(tradeExecutions.id, current.id),
    )
  );
  return otherEntries.length === 0;
};

const storeMergedSize = async (transaction: Transaction, merge: PositionMerge, reported: ReportedPosition): Promise<MergedEntry | null> => {
  const [current] = await transaction.select().from(tradeExecutions).where(eq(tradeExecutions.id, merge.executionId)).for('update');
  if (current?.status !== 'open') return null;
  if (merge.deleteExecId && !(await deletePendingEntry(transaction, merge.deleteExecId))) return null;

  const storedQuantity = parseFloat(current.quantity);
  const size = mergeSizes({
    stored: { quantity: storedQuantity, entryPrice: parseFloat(current.entryPrice) },
    added: { quantity: merge.addedQuantity, entryPrice: merge.addedPrice },
    onTheExchange: reported.size,
    isTheOnlyEntry: await isTheOnlyEntry(transaction, merge, current),
    trackedFill: merge.trackedFill,
    mayBeCountedAlready: merge.mayBeCountedAlready ?? false,
  });
  const [stored] = await transaction.update(tradeExecutions).set({
    entryPrice: size.entryPrice.toString(),
    quantity: size.quantity.toString(),
    ...(reported.liquidationPrice === undefined ? {} : { liquidationPrice: reported.liquidationPrice }),
    updatedAt: new Date(),
  }).where(eq(tradeExecutions.id, current.id)).returning();
  return stored ? { ...size, storedQuantity, stored } : null;
};

const announceMerge = (merge: PositionMerge, merged: MergedEntry, announcedQuantity: number): void => {
  broadcastStoredExecution(merged.stored);

  const wsService = getWebSocketService();
  if (!wsService) return;
  if (merge.deleteExecId) wsService.emitPositionUpdate(merge.walletId, { id: merge.deleteExecId, status: 'merged' });
  if (announcedQuantity <= 0 || !merged.isConfirmed) return;

  emitPositionPyramidedToast(wsService, merge.walletId, {
    executionId: merge.executionId,
    symbol: merge.symbol,
    side: merged.stored.side,
    addedQuantity: announcedQuantity,
    addedPrice: merge.addedPrice,
    newAvgEntryPrice: merged.entryPrice,
    newQuantity: merged.quantity,
  });
};

export const mergeIntoPosition = async (ctx: UserStreamContext, merge: PositionMerge): Promise<boolean> => {
  const { walletId, symbol, executionId, addedQuantity, addedPrice, deleteExecId, trackedFill } = merge;
  const announcedQuantity = merge.announcedQuantity ?? addedQuantity;

  const [execution] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  if (!execution) return false;

  const reported = await readReportedPosition(ctx, merge);
  const merged = await db.transaction((transaction) => storeMergedSize(transaction, merge, reported));
  if (!merged) {
    logger.warn({ executionId, symbol, deleteExecId }, '[FuturesUserStream] Entry no longer pending or position no longer open - not merged');
    return false;
  }

  const { isConfirmed, storedQuantity, stored } = merged;
  if (!isConfirmed) {
    confirmSizeLater({ ctx, walletId, symbol, executionId, storedQuantity, addedQuantity, addedPrice, announcedQuantity, trackedFill });
  }

  const hasProtection = stored.stopLoss ?? stored.takeProfit;
  if (hasProtection && isConfirmed) ctx.scheduleDebouncedSlTpUpdate(executionId, walletId, symbol, { sizeIncreased: true });

  announceMerge(merge, merged, announcedQuantity);

  logger.info(
    { executionId, symbol, newAvgPrice: merged.entryPrice, newQty: merged.quantity, deleteExecId, isConfirmed },
    `[FuturesUserStream] ${merge.logContext ?? 'Pyramided into existing position'} + emitted WS`,
  );
  return true;
};
