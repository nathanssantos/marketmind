import type { SpotOrder } from 'binance';
import { and, eq, isNull, or } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Order, type Wallet } from '../../db/schema';
import { createBinanceClient } from '../binance-client';
import { logger } from '../logger';
import { getMinNotionalFilterService } from '../min-notional-filter';
import { ENDED_ORDER_STATUSES } from '../trading/cancelled-live-entry';
import { withWriteLock } from '../write-op-mutex';
import { announceSpotChanges } from './announce-spot-changes';
import { applyPurchase, applySale, settleWaitingEntry, type SpotTradeChange, type Transaction } from './apply-spot-fills';
import { quantityOf, readSpotOrder, sumSpotFills } from './spot-order-fills';

export interface SpotOrderLookup {
  wallet: Wallet;
  symbol: string;
  orderId: string;
}

export interface SettledSpotOrder {
  order: Order;
  hasEnded: boolean;
  changes: SpotTradeChange[];
}

const TRADES_NOT_ALL_READ_STATUS = 'PARTIALLY_FILLED';

const readStoredOrder = async ({ wallet, orderId }: SpotOrderLookup): Promise<Order | undefined> => {
  const [stored] = await db.select().from(orders).where(and(eq(orders.walletId, wallet.id), eq(orders.orderId, orderId))).limit(1);
  return stored;
};

const protectsATrade = async ({ wallet, orderId }: SpotOrderLookup): Promise<boolean> => {
  const [protectedTrade] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, wallet.id), or(eq(tradeExecutions.stopLossOrderId, orderId), eq(tradeExecutions.takeProfitOrderId, orderId))))
    .limit(1);
  return protectedTrade !== undefined;
};

export const storeSpotOrder = async (wallet: Wallet, order: SpotOrder): Promise<Order> => {
  const orderId = String(order.orderId);
  await db
    .insert(orders)
    .values({
      orderId,
      userId: wallet.userId,
      walletId: wallet.id,
      symbol: order.symbol,
      side: order.side,
      type: order.type,
      price: String(Number(order.price) > 0 ? order.price : order.stopPrice),
      origQty: String(order.origQty),
      executedQty: '0',
      status: 'NEW',
      timeInForce: order.timeInForce,
      time: order.time,
      updateTime: order.updateTime,
      marketType: 'SPOT',
      reduceOnly: order.side === 'SELL',
    })
    .onConflictDoNothing();
  const stored = await readStoredOrder({ wallet, symbol: order.symbol, orderId });
  if (!stored) throw new Error(`Order ${orderId} was not stored`);
  return stored;
};

const countOnce = async (tx: Transaction, { orderId, lastCountedTradeId }: Order, columns: Partial<Order>): Promise<Order> => {
  const isCountedAsRead = lastCountedTradeId === null ? isNull(orders.lastCountedTradeId) : eq(orders.lastCountedTradeId, lastCountedTradeId);
  const [counted] = await tx.update(orders).set(columns).where(and(eq(orders.orderId, orderId), isCountedAsRead)).returning();
  if (!counted) throw new Error(`The fills of order ${orderId} were counted by another reading`);
  return counted;
};

const readStepSize = async (symbol: string): Promise<number> =>
  (await getMinNotionalFilterService().getSymbolFilters('SPOT')).get(symbol)?.stepSize ?? 0;

export const settleSpotOrderInTurn = async (lookup: SpotOrderLookup): Promise<SettledSpotOrder | null> => {
  const { wallet, symbol, orderId } = lookup;
  const known = await readStoredOrder(lookup);
  if (!known && !(await protectsATrade(lookup))) {
    logger.info({ walletId: wallet.id, symbol, orderId }, '[SpotLedger] Order made outside the app, left alone');
    return null;
  }

  const client = createBinanceClient(wallet);
  const { order: onTheExchange, trades, areAllTradesRead } = await readSpotOrder({ client, symbol, orderId });
  const stored = known ?? await storeSpotOrder(wallet, onTheExchange);
  const alreadyCounted = stored.lastCountedTradeId ?? 0;
  const [whole, fresh, stepSize] = await Promise.all([
    sumSpotFills(client, symbol, trades),
    sumSpotFills(client, symbol, trades.filter(({ id }) => id > alreadyCounted)),
    readStepSize(symbol),
  ]);
  const status = areAllTradesRead ? onTheExchange.status : TRADES_NOT_ALL_READ_STATUS;
  const hasEnded = ENDED_ORDER_STATUSES.has(status);

  const { order, changes } = await db.transaction(async (tx) => {
    const counted = await countOnce(tx, stored, {
      status,
      executedQty: quantityOf(trades).toString(),
      updateTime: onTheExchange.updateTime,
      lastCountedTradeId: trades.at(-1)?.id ?? stored.lastCountedTradeId,
    });
    const applied = counted.side === 'BUY'
      ? [...await applyPurchase({ tx, order: counted, fresh }), ...await settleWaitingEntry(tx, counted, hasEnded)]
      : await applySale({ tx, order: counted, fresh, whole, stepSize });
    return { order: counted, changes: applied };
  });

  if (!areAllTradesRead) logger.warn({ walletId: wallet.id, symbol, orderId }, '[SpotLedger] Not every trade of the order could be read, the next check counts the rest');
  if (changes.length > 0 || order.status !== stored.status) announceSpotChanges(order, changes);
  return { order, hasEnded, changes };
};

export const settleSpotOrder = (lookup: SpotOrderLookup): Promise<SettledSpotOrder | null> =>
  withWriteLock(lookup.wallet.id, lookup.symbol, () => settleSpotOrderInTurn(lookup));
