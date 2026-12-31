import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { logger, serializeError } from '../../logging/logger';
import { isChangeLeftToTheStream } from './order-sync-stream-grace';
import type { FuturesAlgoOrderUpdate } from '../user-stream/types';

export type AlgoOrderOnExchange = Awaited<ReturnType<USDMClient['getAlgoOrder']>>;

type ReplayedAlgoStatus = Extract<FuturesAlgoOrderUpdate['o']['X'], 'TRIGGERED' | 'FINISHED'>;

const ALGO_FIRED = 'FIRED';
const ALGO_STATUSES_OF_A_TRIGGERED_ORDER: ReadonlySet<string> = new Set(['TRIGGERING', 'TRIGGERED', 'FINISHED']);
const ORDER_STILL_OPEN = 'NEW';
const ORDER_FILLED = 'FILLED';
const STATUSES_STILL_IN_THE_MATCHING_ENGINE: ReadonlySet<string> = new Set([ORDER_STILL_OPEN, 'PARTIALLY_FILLED']);
const NOTHING_EXECUTED = '0';
const UNKNOWN_ALGO_STATUS_PREFIX = 'ALGO_';
const ENTRY_NOT_OPENED_LOG = '[OrderSync] Filled conditional entry could not be opened — order and execution left untouched';

const ORDER_STATUS_BY_ALGO_STATUS: Readonly<Record<string, string>> = {
  NEW: ORDER_STILL_OPEN,
  TRIGGERING: ORDER_STILL_OPEN,
  CANCELED: 'CANCELED',
  EXPIRED: 'EXPIRED',
  REJECTED: 'EXPIRED',
  TRIGGERED: ALGO_FIRED,
  FINISHED: ALGO_FIRED,
};

export interface StaleOrderRow {
  orderId: string;
  symbol: string;
  type?: string | null;
}

export interface ExchangeOrderReading {
  status: string;
  avgPrice: string;
  executedQty: string;
  updateTime?: number;
  hasTriggered?: boolean;
  filledAlgoOrder?: AlgoOrderOnExchange;
}

export interface FilledAlgoOrder {
  walletId: string;
  algoOrder: AlgoOrderOnExchange;
  executedQty: string;
  avgPrice: string;
}

const readingWithoutFill = (status: string): ExchangeOrderReading => ({
  status,
  avgPrice: NOTHING_EXECUTED,
  executedQty: NOTHING_EXECUTED,
});

interface ConditionalOrderToRead {
  client: USDMClient;
  walletId: string;
  row: StaleOrderRow;
}

const readOrderPlacedByTheTrigger = async (
  { client, walletId, row }: ConditionalOrderToRead,
  algoOrder: AlgoOrderOnExchange,
): Promise<ExchangeOrderReading> => {
  const algoStatus = String(algoOrder.algoStatus);
  const status = ORDER_STATUS_BY_ALGO_STATUS[algoStatus] ?? `${UNKNOWN_ALGO_STATUS_PREFIX}${algoStatus}`;
  if (status !== ALGO_FIRED) return readingWithoutFill(status);

  const placedOrderId = Number(algoOrder.actualOrderId);
  if (!Number.isFinite(placedOrderId) || placedOrderId <= 0) return readingWithoutFill(ORDER_STILL_OPEN);

  try {
    const placedOrder = await guardBinanceCall(() => client.getOrder({ symbol: algoOrder.symbol, orderId: placedOrderId }));
    const placedOrderStatus = String(placedOrder.status ?? '').toUpperCase();
    const executedQty = String(placedOrder.executedQty ?? NOTHING_EXECUTED);

    if (STATUSES_STILL_IN_THE_MATCHING_ENGINE.has(placedOrderStatus)) return readingWithoutFill(placedOrderStatus);

    const endedPartiallyFilled = placedOrderStatus !== ORDER_FILLED && parseFloat(executedQty) > 0;
    if (placedOrderStatus !== ORDER_FILLED && !endedPartiallyFilled) return readingWithoutFill(placedOrderStatus);

    if (endedPartiallyFilled) {
      logger.warn(
        { walletId, orderId: row.orderId, symbol: row.symbol, placedOrderId, placedOrderStatus, executedQty },
        '[OrderSync] Order placed by a triggered conditional order ended partially filled — entry treated as filled',
      );
    }

    return { status: ORDER_FILLED, avgPrice: String(placedOrder.avgPrice ?? NOTHING_EXECUTED), executedQty, filledAlgoOrder: algoOrder };
  } catch (error) {
    logger.warn(
      { walletId, orderId: row.orderId, symbol: row.symbol, placedOrderId, error: serializeError(error) },
      '[OrderSync] Order placed by a triggered conditional order could not be read — order and execution left untouched',
    );
    return readingWithoutFill(ORDER_STILL_OPEN);
  }
};

export const readConditionalOrderOnExchange = async (order: ConditionalOrderToRead): Promise<ExchangeOrderReading> => {
  const { client, row } = order;
  const algoOrder = await guardBinanceCall(() => client.getAlgoOrder({ algoId: Number(row.orderId) }));
  const hasTriggered = ALGO_STATUSES_OF_A_TRIGGERED_ORDER.has(String(algoOrder.algoStatus));
  return { ...(await readOrderPlacedByTheTrigger(order, algoOrder)), hasTriggered };
};

const toAlgoUpdateEvent = ({ algoOrder, executedQty }: FilledAlgoOrder, status: ReplayedAlgoStatus): FuturesAlgoOrderUpdate => {
  const eventTime = Date.now();
  return {
    e: 'ALGO_UPDATE',
    E: eventTime,
    T: eventTime,
    o: {
      aid: algoOrder.algoId,
      caid: algoOrder.clientAlgoId,
      at: algoOrder.algoType,
      s: algoOrder.symbol,
      S: algoOrder.side,
      o: algoOrder.orderType,
      ps: algoOrder.positionSide,
      f: algoOrder.timeInForce,
      q: String(algoOrder.quantity),
      X: status,
      ai: String(algoOrder.actualOrderId),
      ap: String(algoOrder.actualPrice),
      aq: executedQty,
      tp: String(algoOrder.triggerPrice ?? NOTHING_EXECUTED),
      p: String(algoOrder.price ?? NOTHING_EXECUTED),
      wt: algoOrder.workingType,
      R: algoOrder.reduceOnly,
      cp: algoOrder.closePosition,
      pP: algoOrder.priceProtect,
    },
  };
};

const replayAlgoUpdate = async (filledAlgoOrder: FilledAlgoOrder, status: ReplayedAlgoStatus): Promise<void> => {
  const [{ binanceFuturesUserStreamService }, { handleAlgoOrderUpdate }] = await Promise.all([
    import('../binance/binance-futures-user-stream'),
    import('../user-stream/handle-algo-update'),
  ]);
  await handleAlgoOrderUpdate(binanceFuturesUserStreamService, filledAlgoOrder.walletId, toAlgoUpdateEvent(filledAlgoOrder, status));
};

const hasPendingEntry = async (walletId: string, entryOrderId: string): Promise<boolean> => {
  const [pendingEntry] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.status, 'pending'),
        eq(tradeExecutions.entryOrderId, entryOrderId),
      ),
    )
    .limit(1);
  return pendingEntry !== undefined;
};

const recordFillOnPendingEntry = async ({ walletId, algoOrder, executedQty, avgPrice }: FilledAlgoOrder): Promise<void> => {
  const fill = {
    ...(parseFloat(executedQty) > 0 ? { quantity: executedQty } : {}),
    ...(parseFloat(avgPrice) > 0 ? { entryPrice: avgPrice } : {}),
  };
  if (Object.keys(fill).length === 0) return;

  await db
    .update(tradeExecutions)
    .set({ ...fill, updatedAt: new Date() })
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.status, 'pending'),
        eq(tradeExecutions.entryOrderId, String(algoOrder.algoId)),
      ),
    );
};

export const openPendingEntryOfFilledAlgoOrder = async (filledAlgoOrder: FilledAlgoOrder): Promise<boolean> => {
  const { walletId, algoOrder } = filledAlgoOrder;
  const entryOrderId = String(algoOrder.algoId);
  const entry = { walletId, orderId: entryOrderId, symbol: algoOrder.symbol };

  try {
    if (!(await hasPendingEntry(walletId, entryOrderId))) return true;
    if (isChangeLeftToTheStream(algoOrder.updateTime)) return false;
    await recordFillOnPendingEntry(filledAlgoOrder);
    await replayAlgoUpdate(filledAlgoOrder, 'TRIGGERED');
    if (!(await hasPendingEntry(walletId, entryOrderId))) return true;
    logger.warn(entry, ENTRY_NOT_OPENED_LOG);
  } catch (error) {
    logger.warn({ ...entry, error: serializeError(error) }, ENTRY_NOT_OPENED_LOG);
  }

  return false;
};

export const storeFillDetailsOfFilledAlgoOrder = async (filledAlgoOrder: FilledAlgoOrder): Promise<void> => {
  try {
    await replayAlgoUpdate(filledAlgoOrder, 'FINISHED');
  } catch (error) {
    logger.warn(
      { walletId: filledAlgoOrder.walletId, orderId: String(filledAlgoOrder.algoOrder.algoId), symbol: filledAlgoOrder.algoOrder.symbol, error: serializeError(error) },
      '[OrderSync] Fill details of a filled conditional entry could not be stored',
    );
  }
};
