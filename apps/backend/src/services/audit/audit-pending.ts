import type { EntryOrderType, FuturesOrder, PositionSide } from '@marketmind/types';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { PENDING_GRACE_PERIOD_MS } from '../../constants/timing';
import { orders, tradeExecutions, type NewOrder, type TradeExecution, type Wallet } from '../../db/schema';
import { logger } from '../../logging/logger';
import type { FuturesAlgoOrder } from '../binance/binance-futures-client';
import { collectPendingEntryOrderIds } from '../order-sync/order-sync-matching';
import { isFuturesClientOrderIdIssuedByTheApp } from '../trading/submit-outcome-recovery';
import type { AuditContext } from './audit-types';
import { generateExecutionId } from './audit-types';
import { canOrderSyncSettlePendingEntry } from './pending-entry-outcome';

interface OpenEntryOrder {
  orderId: string;
  clientOrderId: string;
  symbol: string;
  orderSide: 'BUY' | 'SELL';
  side: PositionSide;
  type: string;
  price: string | undefined;
  quantity: string;
  reduceOnly: boolean;
  placedAt?: number;
  orderRow: Pick<NewOrder, 'executedQty' | 'timeInForce' | 'time' | 'updateTime'> & { status?: string };
  entryOrderType: EntryOrderType;
  createdNote: string;
}

type AuditTarget = Pick<AuditContext, 'wallet' | 'dryRun' | 'summary'>;

const sideOpenedBy = (orderSide: 'BUY' | 'SELL'): PositionSide => (orderSide === 'BUY' ? 'LONG' : 'SHORT');

const fromLimitOrder = (order: FuturesOrder): OpenEntryOrder => ({
  orderId: order.orderId,
  clientOrderId: order.clientOrderId,
  symbol: order.symbol,
  orderSide: order.side,
  side: sideOpenedBy(order.side),
  type: order.type,
  price: order.price,
  quantity: order.origQty,
  reduceOnly: order.reduceOnly,
  placedAt: order.time,
  orderRow: { executedQty: order.executedQty, status: order.status, timeInForce: order.timeInForce, time: order.time, updateTime: order.updateTime },
  entryOrderType: 'LIMIT',
  createdNote: '[startup-audit] Open LIMIT entry order has no pending execution — creating',
});

const fromAlgoOrder = (order: FuturesAlgoOrder): OpenEntryOrder => ({
  orderId: order.algoId,
  clientOrderId: order.clientAlgoId,
  symbol: order.symbol,
  orderSide: order.side,
  side: sideOpenedBy(order.side),
  type: order.type,
  price: order.triggerPrice,
  quantity: order.quantity,
  reduceOnly: order.reduceOnly,
  placedAt: order.createTime,
  orderRow: { executedQty: '0', status: order.algoStatus },
  entryOrderType: order.type === 'STOP_MARKET' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET',
  createdNote: '[startup-audit] Open algo entry order has no pending execution — creating',
});

const isSameNumber = (first: string | null | undefined, second: string | null | undefined): boolean =>
  parseFloat(first ?? '') === parseFloat(second ?? '');

const findEntryThatLostItsOrder = (pendingEntries: readonly TradeExecution[], order: OpenEntryOrder): TradeExecution | null => {
  if (!isFuturesClientOrderIdIssuedByTheApp(order.clientOrderId)) return null;
  const candidates = pendingEntries.filter((entry) =>
    entry.entryOrderId === null
    && entry.symbol === order.symbol
    && entry.side === order.side
    && entry.entryOrderType === order.type
    && isSameNumber(entry.entryPrice, order.price)
    && isSameNumber(entry.quantity, order.quantity));
  const [onlyCandidate, ...others] = candidates;
  return onlyCandidate && others.length === 0 ? onlyCandidate : null;
};

const giveOrderBackToEntry = async (entry: TradeExecution, orderId: string): Promise<void> => {
  if (!entry.stopLoss && !entry.takeProfit) {
    logger.warn(
      { walletId: entry.walletId, symbol: entry.symbol, executionId: entry.id, orderId },
      `[startup-audit] The entry of ${entry.symbol} got its order back, but its stop and target, if it had any, were not recovered`
    );
  }
  await db
    .update(tradeExecutions)
    .set({ entryOrderId: orderId, updatedAt: new Date() })
    .where(and(eq(tradeExecutions.id, entry.id), eq(tradeExecutions.status, 'pending'), isNull(tradeExecutions.entryOrderId)));
};

const cancelPendingWithoutOrder = async (ctx: AuditContext, dbPending: TradeExecution, now: number): Promise<void> => {
  const { wallet, dryRun, summary, client, openOrderIds, openAlgoOrderIds } = ctx;
  const { id: executionId, symbol, entryOrderId } = dbPending;
  if (!entryOrderId || now - dbPending.createdAt.getTime() < PENDING_GRACE_PERIOD_MS) return;
  if (openOrderIds.has(entryOrderId) || openAlgoOrderIds.has(entryOrderId)) return;

  if (await canOrderSyncSettlePendingEntry({ client, execution: dbPending, entryOrderId })) {
    logger.info(
      { walletId: wallet.id, symbol, executionId, entryOrderId },
      '[startup-audit] Pending execution left to order sync (entry order executed or not known to have ended)'
    );
    return;
  }

  logger.info(
    { walletId: wallet.id, symbol, executionId, entryOrderId },
    '[startup-audit] Cancelled orphaned pending execution (entry order gone)'
  );

  if (!dryRun) {
    await db
      .update(tradeExecutions)
      .set({ status: 'cancelled', updatedAt: new Date() })
      .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'pending')));
  }

  summary.fixed++;
};

const isLinkedToAnExecution = async (walletId: string, entryOrderId: string): Promise<boolean> => {
  const [execution] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.entryOrderId, entryOrderId)))
    .limit(1);
  return execution !== undefined;
};

const storeOrderIfMissing = async ({ id: walletId, userId }: Wallet, order: OpenEntryOrder, lostEntry: TradeExecution | null): Promise<void> => {
  const { orderId, symbol, orderSide, type, price, quantity, reduceOnly, orderRow } = order;
  const [existingOrder] = await db
    .select({ orderId: orders.orderId })
    .from(orders)
    .where(eq(orders.orderId, orderId))
    .limit(1);
  if (existingOrder) return;

  await db.insert(orders).values({
    orderId,
    userId,
    walletId,
    symbol,
    side: orderSide,
    type,
    price: price ?? null,
    origQty: quantity,
    ...orderRow,
    status: orderRow.status ?? 'NEW',
    marketType: 'FUTURES',
    reduceOnly,
    stopLossIntent: lostEntry?.stopLoss,
    takeProfitIntent: lostEntry?.takeProfit,
  });
};

const createPendingExecution = async ({ id: walletId, userId }: Wallet, order: OpenEntryOrder, executionId: string): Promise<void> => {
  const { orderId, symbol, side, price, quantity, placedAt, entryOrderType } = order;
  await db.insert(tradeExecutions).values({
    id: executionId,
    userId,
    walletId,
    symbol,
    side,
    entryOrderId: orderId,
    entryPrice: price ?? '0',
    limitEntryPrice: price,
    quantity,
    status: 'pending',
    openedAt: new Date(placedAt ?? Date.now()),
    entryOrderType,
    marketType: 'FUTURES',
    exitSource: 'MANUAL',
  });
};

const restoreEntry = async ({ wallet, dryRun, summary }: AuditTarget, order: OpenEntryOrder, entriesWithoutOrder: TradeExecution[]): Promise<TradeExecution[]> => {
  const { orderId, symbol, side, entryOrderType, createdNote } = order;
  if (await isLinkedToAnExecution(wallet.id, orderId)) return entriesWithoutOrder;

  const lostEntry = findEntryThatLostItsOrder(entriesWithoutOrder, order);
  const executionId = lostEntry?.id ?? generateExecutionId();
  logger.info(
    { walletId: wallet.id, symbol, orderId, side, executionId, entryOrderType },
    lostEntry ? '[startup-audit] Open entry order given back to the pending execution that lost it' : createdNote
  );

  if (!dryRun) {
    await storeOrderIfMissing(wallet, order, lostEntry);
    if (lostEntry) await giveOrderBackToEntry(lostEntry, orderId);
    else await createPendingExecution(wallet, order, executionId);
  }

  summary.fixed++;
  return dryRun ? entriesWithoutOrder : entriesWithoutOrder.filter((entry) => entry !== lostEntry);
};

export async function auditPending(ctx: AuditContext): Promise<void> {
  const { dbPendingExecutions, openOrders, openAlgoOrders, linkedAlgoIds } = ctx;

  const now = Date.now();
  for (const dbPending of dbPendingExecutions) await cancelPendingWithoutOrder(ctx, dbPending, now);

  const pendingEntryOrderIds = collectPendingEntryOrderIds(dbPendingExecutions);
  const limitEntries = openOrders
    .filter((o) => !o.reduceOnly && !o.closePosition && o.type === 'LIMIT')
    .map(fromLimitOrder);
  const algoEntries = openAlgoOrders
    .filter((o) =>
      !o.reduceOnly &&
      !o.closePosition &&
      (o.type === 'STOP_MARKET' || o.type === 'TAKE_PROFIT_MARKET') &&
      !linkedAlgoIds.has(o.algoId))
    .map(fromAlgoOrder);

  let entriesWithoutOrder = dbPendingExecutions.filter((entry) => entry.entryOrderId === null);
  for (const order of [...limitEntries, ...algoEntries]) {
    if (!pendingEntryOrderIds.has(order.orderId)) entriesWithoutOrder = await restoreEntry(ctx, order, entriesWithoutOrder);
  }
}
