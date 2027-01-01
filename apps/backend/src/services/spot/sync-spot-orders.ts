import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Wallet } from '../../db/schema';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { createBinanceClient } from '../binance/binance-client';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import { logger, serializeError } from '../../logging/logger';
import { withWriteLock } from '../executions/write-op-mutex';
import { confirmSpotOrdersInTurn } from './confirm-spot-orders';
import { settleOrEndSpotOrderInTurn } from './settle-spot-order';
import { followWithProtection } from './spot-order-turn';
import { listWorkingSpotOrders, SPOT_ORDER_IN_DOUBT, WORKING_ORDER_STATUSES, type SpotMarket } from './spot-trade-row';

const listSymbolsToCheck = async ({ id }: Wallet): Promise<string[]> => {
  const [withOrders, withTrades] = await Promise.all([
    db.selectDistinct({ symbol: orders.symbol }).from(orders)
      .where(and(eq(orders.walletId, id), eq(orders.marketType, 'SPOT'), inArray(orders.status, [...WORKING_ORDER_STATUSES, SPOT_ORDER_IN_DOUBT]))),
    db.selectDistinct({ symbol: tradeExecutions.symbol }).from(tradeExecutions)
      .where(and(eq(tradeExecutions.walletId, id), eq(tradeExecutions.marketType, 'SPOT'), eq(tradeExecutions.status, 'open'))),
  ]);
  return [...new Set([...withOrders, ...withTrades].map(({ symbol }) => symbol))];
};

const syncSymbolInTurn = async (market: SpotMarket): Promise<void> => {
  const { wallet, symbol } = market;
  await confirmSpotOrdersInTurn(market);
  const stored = await listWorkingSpotOrders(market);
  if (stored.length > 0) {
    const open = await withinReadLimit(guardBinanceCall(() => createBinanceClient(wallet).getOpenOrders({ symbol })));
    const executedOf = new Map(open.map(({ orderId, executedQty }) => [String(orderId), Number(executedQty)]));
    const changed = stored.filter(({ orderId, executedQty }) => executedOf.get(orderId) !== Number(executedQty));
    for (const order of changed) await settleOrEndSpotOrderInTurn(wallet, order);
    const neverCancelled = stored.filter(({ orderId, cancelRequestedAt }) => cancelRequestedAt !== null && executedOf.has(orderId)).map(({ orderId }) => orderId);
    if (neverCancelled.length > 0) await db.update(orders).set({ cancelRequestedAt: null }).where(and(eq(orders.walletId, wallet.id), inArray(orders.orderId, neverCancelled)));
  }
  await followWithProtection(market);
};

export const syncSpotOrders = async (wallet: Wallet): Promise<void> => {
  for (const symbol of await listSymbolsToCheck(wallet)) {
    try {
      await withWriteLock(wallet.id, symbol, () => syncSymbolInTurn({ wallet, symbol }));
    } catch (error) {
      logger.warn({ walletId: wallet.id, symbol, error: serializeError(error) }, '[SpotSync] Orders not checked, the next pass tries again');
    }
  }
};
