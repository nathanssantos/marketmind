import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Order, type TradeExecution } from '../../db/schema';
import { conflict } from '../../utils/trpc-errors';
import { createBinanceClient } from '../binance/binance-client';
import { logger, serializeError } from '../../logging/logger';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { withWriteLock } from '../executions/write-op-mutex';
import type { Transaction } from './apply-spot-fills';
import { settleSpotOrderInTurn } from './settle-spot-order';
import { findSpotOrderByClientId } from './spot-order-request';
import { SPOT_ORDER_IN_DOUBT, storeWaitingSpotEntry, type SpotMarket } from './spot-trade-row';
import { SENT_ORDER_CAN_STILL_ARRIVE_MS } from './unconfirmed-order-times';

const LINKS = ['entryOrderId', 'stopLossOrderId', 'takeProfitOrderId'] as const;

const LAST_ORDER_NOT_CONFIRMED_YET = 'Binance has not confirmed the last order of this symbol yet. Try again in a few seconds.';

const giveOrderIdToTrades = async (tx: Transaction, { walletId, orderId: clientOrderId }: Order, orderId: string): Promise<TradeExecution[]> => {
  const linked: TradeExecution[] = [];
  for (const link of LINKS) {
    linked.push(...await tx
      .update(tradeExecutions)
      .set({ [link]: orderId, updatedAt: new Date() })
      .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions[link], clientOrderId)))
      .returning());
  }
  return linked;
};

interface ConfirmedOrder {
  market: SpotMarket;
  inDoubt: Order;
  orderId: string;
  isUntouched: boolean;
}

const keepConfirmed = async ({ market, inDoubt, orderId, isUntouched }: ConfirmedOrder): Promise<void> => {
  const { wallet, symbol } = market;
  const { confirmed, linked } = await db.transaction(async (tx) => {
    const [stored] = await tx.insert(orders).values({ ...inDoubt, orderId, status: 'NEW' }).returning();
    const relinked = await giveOrderIdToTrades(tx, inDoubt, orderId);
    await tx.delete(orders).where(and(eq(orders.walletId, wallet.id), eq(orders.orderId, inDoubt.orderId)));
    return { confirmed: stored, linked: relinked };
  });
  logger.info({ walletId: wallet.id, symbol, orderId }, '[SpotSync] The unconfirmed order is on the exchange');
  linked.forEach(broadcastStoredExecution);
  const isNewWaitingEntry = confirmed?.side === 'BUY' && confirmed.type !== 'MARKET' && linked.length === 0;
  if (isNewWaitingEntry) await storeWaitingSpotEntry(confirmed);
  if (!isUntouched) await settleSpotOrderInTurn({ wallet, symbol, orderId });
};

const forgetOrderNeverPlaced = async ({ wallet, symbol }: SpotMarket, { orderId: clientOrderId, side }: Order): Promise<void> => {
  logger.info({ walletId: wallet.id, symbol, clientOrderId }, '[SpotSync] The unconfirmed order never reached the exchange');
  const itsRow = and(eq(orders.walletId, wallet.id), eq(orders.orderId, clientOrderId));
  if (side === 'SELL') {
    const now = Date.now();
    await db.update(orders).set({ status: 'CANCELED', cancelRequestedAt: now, updateTime: now }).where(itsRow);
    return;
  }
  const cancelled = await db.transaction(async (tx) => {
    const ended = await tx
      .update(tradeExecutions)
      .set({ status: 'cancelled', entryOrderId: null, closedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(tradeExecutions.walletId, wallet.id), eq(tradeExecutions.entryOrderId, clientOrderId), eq(tradeExecutions.status, 'pending')))
      .returning();
    await tx.delete(orders).where(itsRow);
    return ended;
  });
  cancelled.forEach(broadcastStoredExecution);
};

export const confirmSpotOrdersInTurn = async (market: SpotMarket): Promise<void> => {
  const { wallet, symbol } = market;
  const inDoubt = await db.select().from(orders)
    .where(and(eq(orders.walletId, wallet.id), eq(orders.symbol, symbol), eq(orders.status, SPOT_ORDER_IN_DOUBT)));
  for (const order of inDoubt) {
    const found = await findSpotOrderByClientId(createBinanceClient(wallet), symbol, order.orderId);
    if (found) {await keepConfirmed({
      market,
      inDoubt: order,
      orderId: String(found.orderId),
      isUntouched: found.status === 'NEW' && Number(found.executedQty) === 0,
    });}
    else if (Date.now() - (order.time ?? 0) < SENT_ORDER_CAN_STILL_ARRIVE_MS) throw conflict(LAST_ORDER_NOT_CONFIRMED_YET);
    else await forgetOrderNeverPlaced(market, order);
  }
};

export const inSpotTurn = <T>(market: SpotMarket, work: () => Promise<T>): Promise<T> =>
  withWriteLock(market.wallet.id, market.symbol, async () => {
    await confirmSpotOrdersInTurn(market);
    return work();
  });

export const confirmSpotOrdersOrLeaveThem = (market: SpotMarket): Promise<void> =>
  confirmSpotOrdersInTurn(market).catch((error: unknown) => {
    logger.warn({ walletId: market.wallet.id, symbol: market.symbol, error: serializeError(error) }, '[SpotSync] An unconfirmed order could not be checked, the next pass tries again');
  });
