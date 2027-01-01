import { TIME_MS } from '@marketmind/types';
import type { SpotOrder } from 'binance';
import { and, eq, isNull, or } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Order, type Wallet } from '../../db/schema';
import { roundToDecimals } from '../../utils/formatters';
import { createBinanceClient } from '../binance/binance-client';
import { isOrderNoLongerKept } from '../binance/binance-errors';
import { logger, serializeError } from '../../logging/logger';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import { ENDED_ORDER_STATUSES } from '../trading/ended-order-statuses';
import { announceSpotChanges } from './announce-spot-changes';
import { applyPurchase, applySale, findOpenSpotTrade, settleWaitingEntry, type SpotTradeChange, type Transaction } from './apply-spot-fills';
import { quantityOf, readSpotOrder, sumSpotFills } from './spot-order-fills';
import { quantityLeftOf, storeWaitingSpotEntry } from './spot-trade-row';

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

const readStoredOrder = async ({ wallet, symbol, orderId }: SpotOrderLookup): Promise<Order | undefined> => {
  const [stored] = await db.select().from(orders).where(and(eq(orders.walletId, wallet.id), eq(orders.symbol, symbol), eq(orders.orderId, orderId))).limit(1);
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

const storeSpotOrder = async (wallet: Wallet, order: SpotOrder): Promise<Order> => {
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

const keepTheRestWaiting = async (order: Order): Promise<void> => {
  const isRestWaiting = order.side === 'BUY' && order.type !== 'MARKET' && Number(order.executedQty) > 0 && quantityLeftOf(order) > 0;
  if (!isRestWaiting) return;
  const [waiting] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, order.walletId), eq(tradeExecutions.entryOrderId, order.orderId), eq(tradeExecutions.status, 'pending')))
    .limit(1);
  if (waiting) return;
  const firstPart = await findOpenSpotTrade(db, order);
  await storeWaitingSpotEntry({ ...order, origQty: roundToDecimals(quantityLeftOf(order)).toString(), stopLossIntent: null, takeProfitIntent: null }, firstPart?.id);
};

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
  if (!hasEnded) await keepTheRestWaiting(order);
  return { order, hasEnded, changes };
};

const NEW_ORDER_CAN_STILL_APPEAR_MS = TIME_MS.DAY;

export const settleOrEndSpotOrderInTurn = async (wallet: Wallet, stored: Order): Promise<void> => {
  const { symbol, orderId, time } = stored;
  try {
    await settleSpotOrderInTurn({ wallet, symbol, orderId });
  } catch (error) {
    const isGoneForGood = isOrderNoLongerKept(error) && Date.now() - (time ?? 0) > NEW_ORDER_CAN_STILL_APPEAR_MS;
    if (!isGoneForGood) throw error;
    logger.warn({ walletId: wallet.id, symbol, orderId }, '[SpotLedger] The exchange no longer keeps this order, counted as ended');
    const { ended, changes } = await db.transaction(async (tx) => {
      const counted = await countOnce(tx, stored, { status: 'EXPIRED', updateTime: Date.now() });
      return { ended: counted, changes: counted.side === 'BUY' ? await settleWaitingEntry(tx, counted, true) : [] };
    });
    announceSpotChanges(ended, changes);
  }
};

export const settleAcceptedSpotOrderInTurn = async (lookup: SpotOrderLookup): Promise<void> => {
  try {
    await settleSpotOrderInTurn(lookup);
  } catch (error) {
    const { wallet, symbol, orderId } = lookup;
    logger.warn({ walletId: wallet.id, symbol, orderId, error: serializeError(error) }, '[SpotLedger] The order was accepted but its fills could not be read, the next check counts them');
  }
};
