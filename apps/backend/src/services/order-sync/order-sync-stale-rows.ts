import type { USDMClient } from 'binance';
import { and, eq, or } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution, type Wallet } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { binanceErrorText, isOrderNotFound } from '../binance/binance-errors';
import { createBinanceFuturesClient, type FuturesAlgoOrder } from '../binance/binance-futures-client';
import { getWebSocketService } from '../websocket';
import { readOrderFields, type OrderFields } from './order-fields-on-exchange';
import {
  openPendingEntryOfFilledAlgoOrder,
  readConditionalOrderOnExchange,
  storeFillDetailsOfFilledAlgoOrder,
  type AlgoOrderOnExchange,
  type StaleOrderRow,
} from './order-sync-conditional-orders';
import { isConditionalOrderType } from './order-sync-matching';
import { openPendingEntryOfFilledOrder } from './order-sync-missed-entry-fills';
import { readSettledOrdersOfPendingEntries } from './order-sync-settled-entry-orders';

type SettledStatus = 'FILLED' | 'CANCELED' | 'EXPIRED';
type RowStatus = SettledStatus | 'STILL_LIVE';

interface RowReading extends Omit<OrderFields, 'status'> {
  status: RowStatus;
  filledAlgoOrder?: AlgoOrderOnExchange;
}

interface StaleRowRequest {
  walletId: string;
  client: USDMClient;
  row: StaleOrderRow;
  exchangePositionAmounts: ReadonlyMap<string, number>;
}

interface SettledRow {
  walletId: string;
  row: StaleOrderRow;
  status: SettledStatus;
  avgPrice: string;
  executedQty: string;
}

const STATUS_BY_BINANCE_STATUS: Readonly<Partial<Record<string, RowStatus>>> = {
  FILLED: 'FILLED',
  CANCELED: 'CANCELED',
  NEW: 'STILL_LIVE',
  PARTIALLY_FILLED: 'STILL_LIVE',
  EXPIRED: 'EXPIRED',
  REJECTED: 'EXPIRED',
};

const NOTHING_READ = { avgPrice: '0', executedQty: '0', lastChangedAt: 0 } as const;

const isRowActive = or(eq(orders.status, 'NEW'), eq(orders.status, 'PARTIALLY_FILLED'));

const statusOf = (binanceStatus: string, { walletId, row }: StaleRowRequest): RowStatus => {
  const status = STATUS_BY_BINANCE_STATUS[binanceStatus];
  if (status) return status;

  logger.warn(
    { walletId, orderId: row.orderId, symbol: row.symbol, binanceStatus },
    '[OrderSync] Unknown Binance status for stale orderId — skipping',
  );
  return 'STILL_LIVE';
};

const readRowOnExchange = async (request: StaleRowRequest): Promise<RowReading> => {
  const { walletId, client, row } = request;
  try {
    const conditionalOrder = isConditionalOrderType(row.type)
      ? await readConditionalOrderOnExchange({ client, walletId, row })
      : null;
    const order = conditionalOrder ?? await guardBinanceCall(() => client.getOrder({ symbol: row.symbol, orderId: Number(row.orderId) }));
    const fields = readOrderFields(order);
    return { ...fields, status: statusOf(fields.status, request), filledAlgoOrder: conditionalOrder?.filledAlgoOrder };
  } catch (err) {
    const isOrderGone = isOrderNotFound(err) || binanceErrorText(err).includes('older than');
    logger.warn(
      { walletId, orderId: row.orderId, symbol: row.symbol, error: serializeError(err) },
      isOrderGone
        ? '[OrderSync] getOrder reports order not found — marking EXPIRED'
        : '[OrderSync] getOrder transient failure — leaving STILL_LIVE for next reconcile cycle',
    );
    return { ...NOTHING_READ, status: isOrderGone ? 'EXPIRED' : 'STILL_LIVE' };
  }
};

const openEntryOfRow = async ({ walletId, row, exchangePositionAmounts }: StaleRowRequest, reading: RowReading): Promise<RowStatus> => {
  const { status, avgPrice, executedQty, lastChangedAt, filledAlgoOrder } = reading;
  if (status === 'STILL_LIVE') return status;

  if (filledAlgoOrder && !(await openPendingEntryOfFilledAlgoOrder({ walletId, algoOrder: filledAlgoOrder, executedQty, avgPrice }))) {
    return 'STILL_LIVE';
  }

  const hasExecuted = status === 'FILLED' || parseFloat(executedQty) > 0;
  if (isConditionalOrderType(row.type) || !hasExecuted) return status;

  const entryOpening = await openPendingEntryOfFilledOrder({
    walletId,
    symbol: row.symbol,
    orderId: row.orderId,
    executedQty,
    avgPrice,
    lastChangedAt,
    exchangePositionAmount: exchangePositionAmounts.get(row.symbol) ?? 0,
  });
  if (entryOpening === 'LEFT_PENDING') return 'STILL_LIVE';
  return entryOpening === 'OPENED' ? 'FILLED' : status;
};

const cancelPendingEntriesOf = async ({ walletId, row }: SettledRow): Promise<void> => {
  const cancelledExecutions = await db
    .update(tradeExecutions)
    .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.status, 'pending'),
        eq(tradeExecutions.entryOrderId, row.orderId),
      ),
    )
    .returning();

  const wsService = getWebSocketService();
  for (const execution of cancelledExecutions) {
    wsService?.emitOrderUpdate(walletId, { id: execution.id, status: 'cancelled' });
    wsService?.emitPositionUpdate(walletId, execution);
  }
};

const showSettledRow = ({ walletId, row: { orderId, symbol }, status, avgPrice, executedQty }: SettledRow): void => {
  const wsService = getWebSocketService();
  if (status === 'FILLED') wsService?.emitOrderUpdate(walletId, { orderId, symbol, status, executedQty, avgPrice });
  else if (status === 'CANCELED') wsService?.emitOrderCancelled(walletId, orderId);
  else wsService?.emitOrderUpdate(walletId, { orderId, symbol, status });
};

const storeSettledRow = async (settled: SettledRow): Promise<void> => {
  const { walletId, row, status, avgPrice, executedQty } = settled;
  await db
    .update(orders)
    .set({ status, updateTime: Date.now(), ...(status === 'FILLED' ? { avgPrice, executedQty } : {}) })
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, row.orderId), isRowActive));

  if (status !== 'FILLED') await cancelPendingEntriesOf(settled);
  showSettledRow(settled);
};

const settleStaleRow = async (request: StaleRowRequest): Promise<RowStatus> => {
  const { walletId, row } = request;
  const reading = await readRowOnExchange(request);
  const status = await openEntryOfRow(request, reading);
  if (status !== 'STILL_LIVE') {
    const { avgPrice, executedQty, filledAlgoOrder } = reading;
    await storeSettledRow({ walletId, row, status, avgPrice, executedQty });
    if (filledAlgoOrder) await storeFillDetailsOfFilledAlgoOrder({ walletId, algoOrder: filledAlgoOrder, executedQty, avgPrice });
  }
  return status;
};

export const reconcileOrdersTable = async ({ wallet, binanceOpenOrders, binanceOpenAlgos, pendingExecutions, exchangePositionAmounts }: {
  wallet: Wallet;
  binanceOpenOrders: readonly { orderId: number | string }[];
  binanceOpenAlgos: readonly FuturesAlgoOrder[];
  pendingExecutions: readonly TradeExecution[];
  exchangePositionAmounts: ReadonlyMap<string, number>;
}): Promise<void> => {
  const walletId = wallet.id;
  const liveIds = new Set<string>([
    ...binanceOpenOrders.map(({ orderId }) => String(orderId)),
    ...binanceOpenAlgos.map(({ algoId }) => algoId),
  ]);

  const dbActiveOrders = await db
    .select({ orderId: orders.orderId, symbol: orders.symbol, type: orders.type })
    .from(orders)
    .where(and(eq(orders.walletId, walletId), isRowActive));

  const activeOrderIds = new Set(dbActiveOrders.map((order) => order.orderId));
  const settledOrdersOfPendingEntries = await readSettledOrdersOfPendingEntries({ walletId, pendingExecutions, activeOrderIds });
  const staleRows = [...dbActiveOrders, ...settledOrdersOfPendingEntries].filter((r) => !liveIds.has(r.orderId));
  if (staleRows.length === 0) return;

  const client = createBinanceFuturesClient(wallet);
  const settledAs = { FILLED: 0, CANCELED: 0, EXPIRED: 0, STILL_LIVE: 0 };
  for (const row of staleRows) {
    settledAs[await settleStaleRow({ walletId, client, row, exchangePositionAmounts })] += 1;
  }

  const { FILLED: filled, CANCELED: canceled, EXPIRED: expired, STILL_LIVE: skippedStillLive } = settledAs;
  logger.info(
    { walletId, fixed: filled + canceled + expired, filled, canceled, expired, skippedStillLive },
    '[OrderSync] Reconciled stale orders with real Binance status',
  );
};
