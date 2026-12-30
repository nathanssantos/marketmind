import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Order, type Wallet } from '../../db/schema';
import { guardBinanceCall } from '../binance-api-cache';
import { createBinanceClient } from '../binance-client';
import { withinReadLimit } from '../bounded-exchange-call';
import { logger, serializeError } from '../logger';
import { withWriteLock } from '../write-op-mutex';
import { SPOT_ORDER_IN_DOUBT, storeWaitingSpotEntry } from './place-spot-order';
import { settleSpotOrderInTurn } from './settle-spot-order';
import { findSpotOrderByClientId } from './spot-order-request';
import { followWithProtection } from './spot-order-turn';
import { listWorkingSpotOrders, WORKING_ORDER_STATUSES, type SpotMarket } from './spot-trade-row';

const listSymbolsToCheck = async ({ id }: Wallet): Promise<string[]> => {
  const [withOrders, withTrades] = await Promise.all([
    db.selectDistinct({ symbol: orders.symbol }).from(orders)
      .where(and(eq(orders.walletId, id), eq(orders.marketType, 'SPOT'), inArray(orders.status, [...WORKING_ORDER_STATUSES, SPOT_ORDER_IN_DOUBT]))),
    db.selectDistinct({ symbol: tradeExecutions.symbol }).from(tradeExecutions)
      .where(and(eq(tradeExecutions.walletId, id), eq(tradeExecutions.marketType, 'SPOT'), eq(tradeExecutions.status, 'open'))),
  ]);
  return [...new Set([...withOrders, ...withTrades].map(({ symbol }) => symbol))];
};

const confirmInTurn = async (market: SpotMarket, inDoubt: Order): Promise<void> => {
  const { wallet, symbol } = market;
  const found = await findSpotOrderByClientId(createBinanceClient(wallet), symbol, inDoubt.orderId);
  if (!found) {
    await db.delete(orders).where(and(eq(orders.walletId, wallet.id), eq(orders.orderId, inDoubt.orderId)));
    logger.info({ walletId: wallet.id, symbol, clientOrderId: inDoubt.orderId }, '[SpotSync] The unconfirmed order never reached the exchange');
    return;
  }
  const orderId = String(found.orderId);
  const [confirmed] = await db
    .update(orders)
    .set({ orderId, status: 'NEW' })
    .where(and(eq(orders.walletId, wallet.id), eq(orders.orderId, inDoubt.orderId)))
    .returning();
  logger.info({ walletId: wallet.id, symbol, orderId }, '[SpotSync] The unconfirmed order is on the exchange');
  if (confirmed?.side === 'BUY' && confirmed.type !== 'MARKET') await storeWaitingSpotEntry(confirmed);
};

const syncSymbolInTurn = async (market: SpotMarket): Promise<void> => {
  const { wallet, symbol } = market;
  const inDoubt = await db.select().from(orders)
    .where(and(eq(orders.walletId, wallet.id), eq(orders.symbol, symbol), eq(orders.status, SPOT_ORDER_IN_DOUBT)));
  for (const order of inDoubt) await confirmInTurn(market, order);

  const stored = await listWorkingSpotOrders(market);
  if (stored.length > 0) {
    const open = await withinReadLimit(guardBinanceCall(() => createBinanceClient(wallet).getOpenOrders({ symbol })));
    const executedOf = new Map(open.map(({ orderId, executedQty }) => [String(orderId), Number(executedQty)]));
    const changed = stored.filter(({ orderId, executedQty }) => executedOf.get(orderId) !== Number(executedQty));
    for (const { orderId } of changed) await settleSpotOrderInTurn({ wallet, symbol, orderId });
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
