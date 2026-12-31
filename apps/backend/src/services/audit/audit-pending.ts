import type { PositionSide } from '@marketmind/types';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { isFuturesClientOrderIdIssuedByTheApp } from '../trading/submit-outcome-recovery';
import type { AuditContext } from './audit-types';
import { generateExecutionId, PENDING_GRACE_PERIOD_MS } from './audit-types';
import { canOrderSyncSettlePendingEntry } from './pending-entry-outcome';

interface OpenEntryOrder {
  clientOrderId: string;
  symbol: string;
  side: PositionSide;
  type: string;
  price: string | undefined;
  quantity: string;
}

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
  return candidates.length === 1 ? candidates[0]! : null;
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

export async function auditPending(ctx: AuditContext): Promise<void> {
  const { wallet, dryRun, summary, dbPendingExecutions, openOrderIds, openAlgoOrderIds, openAlgoOrders, linkedAlgoIds } = ctx;

  const now = Date.now();
  for (const dbPending of dbPendingExecutions) {
    const entryOrderId = dbPending.entryOrderId;
    if (!entryOrderId) continue;

    const createdAt = dbPending.createdAt.getTime();
    const age = now - createdAt;
    if (age < PENDING_GRACE_PERIOD_MS) continue;

    if (!openOrderIds.has(entryOrderId) && !openAlgoOrderIds.has(entryOrderId)) {
      if (await canOrderSyncSettlePendingEntry({ client: ctx.client, execution: dbPending, entryOrderId })) {
        logger.info(
          { walletId: wallet.id, symbol: dbPending.symbol, executionId: dbPending.id, entryOrderId },
          '[startup-audit] Pending execution left to order sync (entry order executed or not known to have ended)'
        );
        continue;
      }

      logger.info(
        { walletId: wallet.id, symbol: dbPending.symbol, executionId: dbPending.id, entryOrderId },
        '[startup-audit] Cancelled orphaned pending execution (entry order gone)'
      );

      if (!dryRun) {
        await db
          .update(tradeExecutions)
          .set({ status: 'cancelled', updatedAt: new Date() })
          .where(and(eq(tradeExecutions.id, dbPending.id), eq(tradeExecutions.status, 'pending')));
      }

      summary.fixed++;
    }
  }

  let entriesWithoutOrder = dbPendingExecutions.filter((entry) => entry.entryOrderId === null);
  const pendingEntryOrderIds = new Set(
    dbPendingExecutions.map((e) => e.entryOrderId).filter(Boolean) as string[]
  );

  const entryLimitOrders = ctx.openOrders.filter(
    (o) => !o.reduceOnly && !o.closePosition && o.type === 'LIMIT'
  );

  for (const openOrder of entryLimitOrders) {
    if (pendingEntryOrderIds.has(openOrder.orderId)) continue;

    const [existingPending] = await db
      .select({ id: tradeExecutions.id })
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, wallet.id),
          eq(tradeExecutions.entryOrderId, openOrder.orderId)
        )
      )
      .limit(1);

    if (existingPending) continue;

    const side: PositionSide = openOrder.side === 'BUY' ? 'LONG' : 'SHORT';
    const entryThatLostItsOrder = findEntryThatLostItsOrder(entriesWithoutOrder, {
      clientOrderId: openOrder.clientOrderId, symbol: openOrder.symbol, side, type: openOrder.type, price: openOrder.price, quantity: openOrder.origQty,
    });
    const executionId = entryThatLostItsOrder?.id ?? generateExecutionId();

    logger.info(
      { walletId: wallet.id, symbol: openOrder.symbol, orderId: openOrder.orderId, side, executionId },
      entryThatLostItsOrder
        ? '[startup-audit] Open entry order given back to the pending execution that lost it'
        : '[startup-audit] Open LIMIT entry order has no pending execution — creating'
    );

    if (!dryRun) {
      const [existingOrder] = await db
        .select({ orderId: orders.orderId })
        .from(orders)
        .where(eq(orders.orderId, openOrder.orderId))
        .limit(1);

      if (!existingOrder) {
        await db.insert(orders).values({
          orderId: openOrder.orderId,
          userId: wallet.userId,
          walletId: wallet.id,
          symbol: openOrder.symbol,
          side: openOrder.side,
          type: openOrder.type,
          price: openOrder.price,
          origQty: openOrder.origQty,
          executedQty: openOrder.executedQty,
          status: openOrder.status,
          timeInForce: openOrder.timeInForce,
          time: openOrder.time,
          updateTime: openOrder.updateTime,
          marketType: 'FUTURES',
          reduceOnly: openOrder.reduceOnly,
          stopLossIntent: entryThatLostItsOrder?.stopLoss,
          takeProfitIntent: entryThatLostItsOrder?.takeProfit,
        });
      }

      if (entryThatLostItsOrder) {
        await giveOrderBackToEntry(entryThatLostItsOrder, openOrder.orderId);
        entriesWithoutOrder = entriesWithoutOrder.filter((entry) => entry !== entryThatLostItsOrder);
        summary.fixed++;
        continue;
      }

      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: wallet.userId,
        walletId: wallet.id,
        symbol: openOrder.symbol,
        side,
        entryOrderId: openOrder.orderId,
        entryPrice: openOrder.price,
        limitEntryPrice: openOrder.price,
        quantity: openOrder.origQty,
        status: 'pending',
        openedAt: new Date(openOrder.time ?? Date.now()),
        entryOrderType: 'LIMIT',
        marketType: 'FUTURES',
        exitSource: 'MANUAL',
      });
    }

    summary.fixed++;
  }

  const pendingAlgoEntryIds = new Set(
    dbPendingExecutions.map((e) => e.entryOrderId).filter(Boolean) as string[]
  );

  const algoEntryOrders = openAlgoOrders.filter(
    (o) =>
      !o.reduceOnly &&
      !o.closePosition &&
      (o.type === 'STOP_MARKET' || o.type === 'TAKE_PROFIT_MARKET') &&
      !linkedAlgoIds.has(o.algoId)
  );

  for (const algoOrder of algoEntryOrders) {
    if (pendingAlgoEntryIds.has(algoOrder.algoId)) continue;

    const [existingPending] = await db
      .select({ id: tradeExecutions.id })
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, wallet.id),
          eq(tradeExecutions.entryOrderId, algoOrder.algoId)
        )
      )
      .limit(1);

    if (existingPending) continue;

    const side: PositionSide = algoOrder.side === 'BUY' ? 'LONG' : 'SHORT';
    const entryThatLostItsOrder = findEntryThatLostItsOrder(entriesWithoutOrder, {
      clientOrderId: algoOrder.clientAlgoId, symbol: algoOrder.symbol, side, type: algoOrder.type, price: algoOrder.triggerPrice, quantity: algoOrder.quantity,
    });
    const executionId = entryThatLostItsOrder?.id ?? generateExecutionId();
    const entryOrderType = algoOrder.type === 'STOP_MARKET' ? 'STOP_MARKET' : 'TAKE_PROFIT_MARKET';

    logger.info(
      { walletId: wallet.id, symbol: algoOrder.symbol, algoId: algoOrder.algoId, side, executionId, entryOrderType },
      entryThatLostItsOrder
        ? '[startup-audit] Open entry order given back to the pending execution that lost it'
        : '[startup-audit] Open algo entry order has no pending execution — creating'
    );

    if (!dryRun) {
      const [existingOrder] = await db
        .select({ orderId: orders.orderId })
        .from(orders)
        .where(eq(orders.orderId, algoOrder.algoId))
        .limit(1);

      if (!existingOrder) {
        await db.insert(orders).values({
          orderId: algoOrder.algoId,
          userId: wallet.userId,
          walletId: wallet.id,
          symbol: algoOrder.symbol,
          side: algoOrder.side,
          type: algoOrder.type,
          price: algoOrder.triggerPrice ?? null,
          origQty: algoOrder.quantity,
          executedQty: '0',
          status: algoOrder.algoStatus ?? 'NEW',
          marketType: 'FUTURES',
          reduceOnly: algoOrder.reduceOnly,
          stopLossIntent: entryThatLostItsOrder?.stopLoss,
          takeProfitIntent: entryThatLostItsOrder?.takeProfit,
        });
      }

      if (entryThatLostItsOrder) {
        await giveOrderBackToEntry(entryThatLostItsOrder, algoOrder.algoId);
        entriesWithoutOrder = entriesWithoutOrder.filter((entry) => entry !== entryThatLostItsOrder);
        summary.fixed++;
        continue;
      }

      await db.insert(tradeExecutions).values({
        id: executionId,
        userId: wallet.userId,
        walletId: wallet.id,
        symbol: algoOrder.symbol,
        side,
        entryOrderId: algoOrder.algoId,
        entryPrice: algoOrder.triggerPrice ?? '0',
        limitEntryPrice: algoOrder.triggerPrice,
        quantity: algoOrder.quantity,
        status: 'pending',
        openedAt: new Date(algoOrder.createTime ?? Date.now()),
        entryOrderType,
        marketType: 'FUTURES',
        exitSource: 'MANUAL',
      });
    }

    summary.fixed++;
  }
}
