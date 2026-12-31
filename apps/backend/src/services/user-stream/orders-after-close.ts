import type { FuturesOrder } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq, inArray, or } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import type { FuturesAlgoOrder } from '../../exchange/futures-client';
import { rememberCancelByTheApp } from '../executions/app-cancelled-orders';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { isOrderNotFound } from '../binance/binance-errors';
import { getOpenAlgoOrders, getOpenOrders, getPosition } from '../binance/binance-futures-client';
import { ORDER_REQUEST_LIMIT_MS, withinReadLimit, withinTimeLimit } from '../binance/bounded-exchange-call';
import { logger, serializeError } from '../../logging/logger';
import { followUpOrderLeftAfterClose } from '../order-sync/old-protection-order';
import type { ProtectionLeg } from '../trading/entry-protection';
import { cancelExchangeOrder, storedProtectionOrdersOf, type ExchangeOrderRef } from './cancel-exchange-orders';

interface OrderToCancelAfterClose extends ExchangeOrderRef {
  leg: ProtectionLeg | null;
  price: string | null;
}

interface OrdersOfSymbol {
  apiClient: USDMClient;
  walletId: string;
  symbol: string;
}

interface OrdersOfClose {
  orders: OrderToCancelAfterClose[];
  closedEntryIds: string[];
}

interface ClosedPositionOrders extends OrdersOfSymbol, OrdersOfClose {
  isCloseConfirmed: boolean;
  quickAttempts?: number;
}

const legOf = ({ type, reduceOnly, closePosition }: Pick<FuturesOrder | FuturesAlgoOrder, 'type' | 'reduceOnly' | 'closePosition'>): ProtectionLeg | null => {
  if (!reduceOnly && !closePosition) return null;
  if (type.startsWith('TAKE_PROFIT')) return 'TAKE_PROFIT';
  return type.includes('STOP') ? 'STOP_LOSS' : null;
};

const firstPrice = (...prices: (string | undefined)[]): string | null =>
  prices.find((price) => parseFloat(price ?? '0') > 0) ?? null;

const readOrdersOnTheExchange = async ({ apiClient, walletId, symbol }: OrdersOfSymbol): Promise<OrderToCancelAfterClose[] | null> => {
  try {
    const [regularOrders, algoOrders] = await withinReadLimit(Promise.all([getOpenOrders(apiClient, symbol), getOpenAlgoOrders(apiClient, symbol)]));
    return [
      ...regularOrders.map((order) => ({ symbol, orderId: order.orderId, isAlgo: false, leg: legOf(order), price: firstPrice(order.stopPrice, order.price) })),
      ...algoOrders.map((order) => ({ symbol, orderId: order.algoId, isAlgo: true, leg: legOf(order), price: firstPrice(order.triggerPrice, order.price) })),
    ];
  } catch (error) {
    logger.warn(
      { walletId, symbol, error: serializeError(error) },
      '[OrdersAfterClose] Open orders not read before the close - only the stored stop and target will be cancelled, an order placed by hand may stay'
    );
    return null;
  }
};

export const readOrdersToCancelAfterClose = async (target: OrdersOfSymbol): Promise<OrdersOfClose> => {
  const [ordersOnTheExchange, entries] = await Promise.all([
    readOrdersOnTheExchange(target),
    db
      .select()
      .from(tradeExecutions)
      .where(and(
        eq(tradeExecutions.walletId, target.walletId),
        eq(tradeExecutions.symbol, target.symbol),
        inArray(tradeExecutions.status, ['open', 'pending']),
        eq(tradeExecutions.marketType, 'FUTURES'),
      )),
  ]);
  return {
    orders: ordersOnTheExchange ?? entries.filter(({ status }) => status === 'open').flatMap(storedProtectionOrdersOf),
    closedEntryIds: entries.map(({ id }) => id),
  };
};

const readEntriesProtectedBy = async (walletId: string, orderId: string): Promise<string[]> => {
  const entries = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, walletId),
      inArray(tradeExecutions.status, ['open', 'pending']),
      or(
        eq(tradeExecutions.stopLossAlgoId, orderId),
        eq(tradeExecutions.stopLossOrderId, orderId),
        eq(tradeExecutions.takeProfitAlgoId, orderId),
        eq(tradeExecutions.takeProfitOrderId, orderId),
      ),
    ));
  return entries.map(({ id }) => id);
};

const readFinalState = async (apiClient: USDMClient, { symbol, orderId, isAlgo }: ExchangeOrderRef): Promise<unknown> => {
  if (isAlgo) {
    const { algoStatus, actualOrderId } = await guardBinanceCall(() => apiClient.getAlgoOrder({ algoId: Number(orderId) }));
    return { status: algoStatus, placedOrderId: actualOrderId };
  }
  const { status, executedQty } = await guardBinanceCall(() => apiClient.getOrder({ symbol, orderId: Number(orderId) }));
  return { status, executedQty };
};

const logOrderGone = async (apiClient: USDMClient, order: ExchangeOrderRef): Promise<void> => {
  const finalState = await readFinalState(apiClient, order).catch(() => 'UNKNOWN');
  logger.info({ ...order, finalState }, '[OrdersAfterClose] Order no longer on the exchange - a fill of it, if any, is left to the stream and the order sync');
};

const isRestOfTheCloseHeld = async ({ apiClient, symbol, closedEntryIds }: ClosedPositionOrders): Promise<boolean> => {
  if (closedEntryIds.length === 0) return false;
  const entriesStillOpen = await db
    .select({ side: tradeExecutions.side })
    .from(tradeExecutions)
    .where(and(inArray(tradeExecutions.id, closedEntryIds), eq(tradeExecutions.status, 'open')));
  if (entriesStillOpen.length === 0) return false;

  const positionAmount = parseFloat((await getPosition(apiClient, symbol))?.positionAmt ?? '0');
  return entriesStillOpen.some(({ side }) => (side === 'LONG' ? positionAmount > 0 : positionAmount < 0));
};

const protectsAnotherEntry = async ({ walletId, closedEntryIds }: ClosedPositionOrders, { orderId }: OrderToCancelAfterClose): Promise<boolean> =>
  (await readEntriesProtectedBy(walletId, orderId)).some((id) => !closedEntryIds.includes(id));

const reasonOrderStays = async (closed: ClosedPositionOrders, order: OrderToCancelAfterClose): Promise<string | null> => {
  const { apiClient, walletId } = closed;
  const { symbol, orderId, isAlgo, leg } = order;
  try {
    if (await protectsAnotherEntry(closed, order)) {
      logger.info({ walletId, ...order }, '[OrdersAfterClose] Order protects another entry - left alone');
      return null;
    }
    if (leg && await isRestOfTheCloseHeld(closed)) {
      logger.warn({ walletId, ...order }, '[OrdersAfterClose] Part of the position is still held after the close - its stop or target was left in place');
      return null;
    }
    rememberCancelByTheApp(orderId);
    await guardBinanceCall(async () => {
      if (isAlgo) await withinTimeLimit(apiClient.cancelAlgoOrder({ algoId: Number(orderId) }), ORDER_REQUEST_LIMIT_MS);
      else await withinTimeLimit(apiClient.cancelOrder({ symbol, orderId: Number(orderId) }), ORDER_REQUEST_LIMIT_MS);
    });
    return null;
  } catch (error) {
    if (!isOrderNotFound(error)) return serializeError(error);
    await logOrderGone(apiClient, order);
    return null;
  }
};

export const cancelOrdersAfterClose = async (closed: ClosedPositionOrders): Promise<void> => {
  const { apiClient, walletId, orders, isCloseConfirmed, quickAttempts } = closed;
  const mayStillNeedProtection = !isCloseConfirmed && await isRestOfTheCloseHeld(closed).catch(() => true);
  await Promise.all(orders.map(async (order) => {
    const isShared = await protectsAnotherEntry(closed, order).catch(() => null);
    if (isShared) return;
    const waitsForTheRetry = isShared === null || (mayStillNeedProtection && order.leg !== null);
    if (!waitsForTheRetry && await cancelExchangeOrder(apiClient, { symbol: order.symbol, orderId: order.orderId, isAlgo: order.isAlgo }, quickAttempts)) return;
    followUpOrderLeftAfterClose({ ...order, walletId, cancel: () => reasonOrderStays(closed, order) });
  }));
};

export const cancelStoredProtectionOrders = (
  apiClient: USDMClient,
  execution: typeof tradeExecutions.$inferSelect,
  { quickAttempts }: Pick<ClosedPositionOrders, 'quickAttempts'> = {},
): Promise<void> => {
  const { id, walletId, symbol } = execution;
  return cancelOrdersAfterClose({ apiClient, walletId, symbol, orders: storedProtectionOrdersOf(execution), closedEntryIds: [id], isCloseConfirmed: true, quickAttempts });
};
