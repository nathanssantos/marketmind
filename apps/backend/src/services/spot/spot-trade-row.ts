import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Order, type TradeExecution, type Wallet } from '../../db/schema';
import { broadcastStoredExecution } from '../stored-execution-broadcast';
import type { SentSpotOrder } from './spot-order-request';

export interface SpotMarket {
  wallet: Wallet;
  symbol: string;
}

export const WORKING_ORDER_STATUSES = ['NEW', 'PARTIALLY_FILLED'];

export const NO_ORDERS_IN_PLACE = { stopLossOrderId: null, stopLossAlgoId: null, stopLossIsAlgo: false, takeProfitOrderId: null, takeProfitAlgoId: null, takeProfitIsAlgo: false } as const;

export const readOpenSpotTrade = async (executionId: string): Promise<TradeExecution | null> => {
  const [trade] = await db.select().from(tradeExecutions).where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open'))).limit(1);
  return trade ?? null;
};

export const updateOpenSpotTrade = async (executionId: string, columns: Partial<TradeExecution>): Promise<TradeExecution> => {
  const [stored] = await db
    .update(tradeExecutions)
    .set({ ...columns, updatedAt: new Date() })
    .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
    .returning();
  if (!stored) throw new Error(`Trade ${executionId} is no longer open`);
  broadcastStoredExecution(stored);
  return stored;
};

export const storeSentSpotOrder = async (wallet: Wallet, sent: SentSpotOrder, extra: Partial<Order> = {}): Promise<Order> => {
  const [stored] = await db
    .insert(orders)
    .values({
      orderId: sent.orderId,
      userId: wallet.userId,
      walletId: wallet.id,
      symbol: sent.symbol,
      side: sent.side,
      type: sent.type,
      price: sent.price ?? sent.stopPrice ?? '0',
      origQty: sent.quantity,
      executedQty: '0',
      status: 'NEW',
      time: sent.time,
      updateTime: sent.time,
      marketType: 'SPOT',
      reduceOnly: sent.side === 'SELL',
      ...extra,
    })
    .returning();
  if (!stored) throw new Error(`Order ${sent.orderId} was not stored`);
  return stored;
};

export const listWorkingSpotOrders = ({ wallet, symbol }: SpotMarket): Promise<Order[]> =>
  db
    .select()
    .from(orders)
    .where(and(eq(orders.walletId, wallet.id), eq(orders.symbol, symbol), eq(orders.marketType, 'SPOT'), inArray(orders.status, WORKING_ORDER_STATUSES)));

export const readSpotOrderRows = async (wallet: Wallet, orderIds: string[]): Promise<Order[]> =>
  orderIds.length === 0 ? [] : db.select().from(orders).where(and(eq(orders.walletId, wallet.id), inArray(orders.orderId, orderIds)));

export const quantityLeftOf = ({ origQty, executedQty }: Order): number => Number(origQty) - Number(executedQty);
