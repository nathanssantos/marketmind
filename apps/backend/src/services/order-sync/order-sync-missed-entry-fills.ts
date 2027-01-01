import type { PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { isChangeLeftToTheStream } from './order-sync-stream-grace';

export type EntryOpening = 'OPENED' | 'NOTHING_TO_OPEN' | 'LEFT_PENDING';

export interface FilledEntryOrder {
  walletId: string;
  symbol: string;
  orderId: string;
  executedQty: string;
  avgPrice: string;
  lastChangedAt: number;
  exchangePositionAmount: number;
}

const COMMISSION_NOT_REPORTED = '0';
const COMMISSION_ASSET_NOT_REPORTED = '';
const ENTRY_NOT_OPENED_LOG = '[OrderSync] Filled entry order could not be opened — order and execution left untouched';
const ORDERED_QUANTITY_UNKNOWN_LOG = '[OrderSync] Filled entry order has no stored quantity, so what is already open is unknown — order and execution left untouched';
const ADD_WITHOUT_POSITION_LOG = '[OrderSync] Filled add not replayed without its position on the exchange — order and execution left untouched';

const pendingAddsAlreadyReported = new Set<string>();

const readPendingExecutionOfEntryOrder = async (walletId: string, orderId: string): Promise<TradeExecution | undefined> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.status, 'pending'),
        eq(tradeExecutions.entryOrderId, orderId),
      ),
    )
    .limit(1);
  return execution;
};

const readOrderedQuantity = async (walletId: string, orderId: string): Promise<number | null> => {
  const [order] = await db
    .select({ quantity: orders.origQty })
    .from(orders)
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, orderId)))
    .limit(1);
  const quantity = parseFloat(order?.quantity ?? '');
  return quantity > 0 ? quantity : null;
};

const readQuantityOnOpenRows = async ({ walletId, symbol, side }: {
  walletId: string;
  symbol: string;
  side: PositionSide;
}): Promise<number | null> => {
  const openRows = await db
    .select({ quantity: tradeExecutions.quantity })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.marketType, 'FUTURES'),
        eq(tradeExecutions.side, side),
      ),
    );
  if (openRows.length === 0) return null;
  return openRows.reduce((total, row) => total + parseFloat(row.quantity), 0);
};

const reportWaitingAddOnce = async (pendingExecutionId: string, entry: Pick<FilledEntryOrder, 'walletId' | 'symbol' | 'orderId'>): Promise<void> => {
  if (pendingAddsAlreadyReported.has(pendingExecutionId)) return;
  const [addOrder] = await db
    .select({ protectionMode: orders.protectionMode, stopLossIntent: orders.stopLossIntent })
    .from(orders)
    .where(and(eq(orders.walletId, entry.walletId), eq(orders.orderId, entry.orderId)))
    .limit(1);
  const ownStopNotPlaced = addOrder?.protectionMode === 'INDEPENDENT' && addOrder.stopLossIntent !== null;
  pendingAddsAlreadyReported.add(pendingExecutionId);
  logger.warn({ ...entry, ownStopNotPlaced }, ADD_WITHOUT_POSITION_LOG);
};

export const openPendingEntryOfFilledOrder = async (filledOrder: FilledEntryOrder): Promise<EntryOpening> => {
  const { walletId, symbol, orderId, executedQty, avgPrice, lastChangedAt, exchangePositionAmount } = filledOrder;
  const entry = { walletId, orderId, symbol };
  const executedQuantity = parseFloat(executedQty);

  try {
    const pendingExecution = await readPendingExecutionOfEntryOrder(walletId, orderId);
    if (!pendingExecution) return 'NOTHING_TO_OPEN';

    const [{ binanceFuturesUserStreamService }, { handlePendingFill }, { quantityNotOpenedYet, withoutFloatNoise }] = await Promise.all([
      import('../binance/binance-futures-user-stream'),
      import('../user-stream/handle-pending-fill'),
      import('../user-stream/entry-order-rows'),
    ]);

    const orderQuantity = await readOrderedQuantity(walletId, orderId);
    if (orderQuantity === null) {
      logger.warn(entry, ORDERED_QUANTITY_UNKNOWN_LOG);
      return 'LEFT_PENDING';
    }

    const restingQuantity = parseFloat(pendingExecution.quantity);
    const quantityToOpen = quantityNotOpenedYet({
      orderQuantity,
      executedQuantity,
      restingQuantity,
    });
    if (quantityToOpen === 0) return 'NOTHING_TO_OPEN';

    if (isChangeLeftToTheStream(lastChangedAt)) return 'LEFT_PENDING';

    const quantityOnOpenRows = await readQuantityOnOpenRows({ walletId, symbol, side: pendingExecution.side });
    const quantityOnExchange = pendingExecution.side === 'LONG' ? exchangePositionAmount : -exchangePositionAmount;
    if (quantityOnOpenRows !== null && quantityOnExchange <= 0) {
      await reportWaitingAddOnce(pendingExecution.id, entry);
      return 'LEFT_PENDING';
    }

    const quantityMissingOnOpenRows = Math.max(0, withoutFloatNoise(quantityOnExchange - (quantityOnOpenRows ?? 0)));
    await handlePendingFill({
      ctx: binanceFuturesUserStreamService,
      walletId,
      pendingExecutionId: pendingExecution.id,
      symbol,
      orderId,
      fillPrice: parseFloat(avgPrice),
      executedQuantity,
      quantityToMerge: Math.min(quantityToOpen, quantityMissingOnOpenRows),
      quantityToProtect: quantityToOpen,
      commission: COMMISSION_NOT_REPORTED,
      commissionAsset: COMMISSION_ASSET_NOT_REPORTED,
      filledAt: lastChangedAt,
    });

    if (!(await readPendingExecutionOfEntryOrder(walletId, orderId))) {
      pendingAddsAlreadyReported.delete(pendingExecution.id);
      return 'OPENED';
    }
    logger.warn(entry, ENTRY_NOT_OPENED_LOG);
  } catch (error) {
    logger.warn({ ...entry, error: serializeError(error) }, ENTRY_NOT_OPENED_LOG);
  }

  return 'LEFT_PENDING';
};
