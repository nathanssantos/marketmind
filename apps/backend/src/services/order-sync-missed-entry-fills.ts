import type { PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { orders, tradeExecutions, type TradeExecution } from '../db/schema';
import { getBinanceTimeOffset } from './binance-time-sync';
import { logger, serializeError } from './logger';

export type EntryOpening = 'OPENED' | 'NOTHING_TO_OPEN' | 'LEFT_PENDING';

export interface FilledEntryOrder {
  walletId: string;
  symbol: string;
  orderId: string;
  executedQty: string;
  avgPrice: string;
  orderFilledCompletely: boolean;
  lastChangedAt: number;
  exchangePositionAmount: number;
}

const FILL_LEFT_TO_THE_STREAM_MS = 15_000;
const QUANTITY_TOLERANCE = 1e-8;
const COMMISSION_NOT_REPORTED = '0';
const COMMISSION_ASSET_NOT_REPORTED = '';
const ORDER_SIDE_THAT_OPENS: Record<PositionSide, 'BUY' | 'SELL'> = { LONG: 'BUY', SHORT: 'SELL' };
const ENTRY_NOT_OPENED_LOG = '[OrderSync] Filled entry order could not be opened — order and execution left untouched';
const ADD_WITHOUT_POSITION_LOG = '[OrderSync] Filled add not replayed without its position on the exchange — order and execution left untouched';
const ADD_ALREADY_COUNTED_LOG = '[OrderSync] Filled add already in the open quantity waits for the user stream — order and execution left untouched';

const pendingAddsAlreadyReported = new Set<string>();

const readExecutionOfEntryOrder = async (walletId: string, orderId: string, status: 'pending' | 'open'): Promise<TradeExecution | undefined> => {
  const [execution] = await db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.status, status),
        eq(tradeExecutions.entryOrderId, orderId),
      ),
    )
    .limit(1);
  return execution;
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

const reportWaitingAddOnce = async (pendingExecutionId: string, entry: Pick<FilledEntryOrder, 'walletId' | 'symbol' | 'orderId'>, message: string): Promise<void> => {
  if (pendingAddsAlreadyReported.has(pendingExecutionId)) return;
  const [addOrder] = await db
    .select({ protectionMode: orders.protectionMode, stopLossIntent: orders.stopLossIntent })
    .from(orders)
    .where(and(eq(orders.walletId, entry.walletId), eq(orders.orderId, entry.orderId)))
    .limit(1);
  const ownStopNotPlaced = addOrder?.protectionMode === 'INDEPENDENT' && addOrder.stopLossIntent !== null;
  pendingAddsAlreadyReported.add(pendingExecutionId);
  logger.warn({ ...entry, ownStopNotPlaced }, message);
};

export const openPendingEntryOfFilledOrder = async (filledOrder: FilledEntryOrder): Promise<EntryOpening> => {
  const { walletId, symbol, orderId, executedQty, avgPrice, orderFilledCompletely, lastChangedAt, exchangePositionAmount } = filledOrder;
  const entry = { walletId, orderId, symbol };

  try {
    const pendingExecution = await readExecutionOfEntryOrder(walletId, orderId, 'pending');
    if (!pendingExecution) return 'NOTHING_TO_OPEN';
    if (!orderFilledCompletely && (await readExecutionOfEntryOrder(walletId, orderId, 'open'))) return 'NOTHING_TO_OPEN';
    const exchangeTime = Date.now() + getBinanceTimeOffset();
    if (exchangeTime - lastChangedAt < FILL_LEFT_TO_THE_STREAM_MS) return 'LEFT_PENDING';

    const [{ binanceFuturesUserStreamService }, { handlePendingFill }] = await Promise.all([
      import('./binance-futures-user-stream'),
      import('./user-stream/handle-pending-fill'),
    ]);

    const quantityOnOpenRows = await readQuantityOnOpenRows({ walletId, symbol, side: pendingExecution.side });
    if (quantityOnOpenRows !== null) {
      const quantityOnExchange = pendingExecution.side === 'LONG' ? exchangePositionAmount : -exchangePositionAmount;
      if (quantityOnExchange <= 0) {
        await reportWaitingAddOnce(pendingExecution.id, entry, ADD_WITHOUT_POSITION_LOG);
        return 'LEFT_PENDING';
      }

      const quantityMissingOnOpenRows = quantityOnExchange - quantityOnOpenRows;
      const fillIsMissingOnOpenRows = quantityMissingOnOpenRows + QUANTITY_TOLERANCE >= parseFloat(executedQty);
      if (!fillIsMissingOnOpenRows && !binanceFuturesUserStreamService.connections.has(walletId)) {
        await reportWaitingAddOnce(pendingExecution.id, entry, ADD_ALREADY_COUNTED_LOG);
        return 'LEFT_PENDING';
      }
    }

    await handlePendingFill(
      binanceFuturesUserStreamService,
      walletId,
      { ...pendingExecution, quantity: executedQty },
      symbol,
      ORDER_SIDE_THAT_OPENS[pendingExecution.side],
      Number(orderId),
      avgPrice,
      avgPrice,
      executedQty,
      COMMISSION_NOT_REPORTED,
      COMMISSION_ASSET_NOT_REPORTED,
    );

    if (!(await readExecutionOfEntryOrder(walletId, orderId, 'pending'))) {
      pendingAddsAlreadyReported.delete(pendingExecution.id);
      return 'OPENED';
    }
    logger.warn(entry, ENTRY_NOT_OPENED_LOG);
  } catch (error) {
    logger.warn({ ...entry, error: serializeError(error) }, ENTRY_NOT_OPENED_LOG);
  }

  return 'LEFT_PENDING';
};
