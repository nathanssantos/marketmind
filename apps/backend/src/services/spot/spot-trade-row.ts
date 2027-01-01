import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Order, type TradeExecution, type Wallet } from '../../db/schema';
import { generateEntityId } from '../../utils/id';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import type { SentSpotOrder, SpotOrderType } from './spot-order-request';

export interface SpotMarket {
  wallet: Wallet;
  symbol: string;
}

export const WORKING_ORDER_STATUSES = ['NEW', 'PARTIALLY_FILLED'];
export const SPOT_ORDER_IN_DOUBT = 'UNCONFIRMED_SPOT';

const ENTRY_TYPE_SHOWN = { LIMIT: 'LIMIT', STOP_LOSS: 'STOP_MARKET', STOP_LOSS_LIMIT: 'STOP_MARKET', TAKE_PROFIT: 'TAKE_PROFIT_MARKET', TAKE_PROFIT_LIMIT: 'TAKE_PROFIT_MARKET', MARKET: 'MARKET' } as const;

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

export const storeWaitingSpotEntry = async (order: Order, restOfExecutionId: string | null = null): Promise<void> => {
  const [waiting] = await db
    .insert(tradeExecutions)
    .values({
      id: generateEntityId(),
      userId: order.userId,
      walletId: order.walletId,
      symbol: order.symbol,
      side: 'LONG',
      marketType: 'SPOT',
      leverage: 1,
      status: 'pending',
      entryPrice: order.price ?? '0',
      limitEntryPrice: order.price,
      quantity: order.origQty ?? '0',
      entryOrderId: order.orderId,
      entryOrderType: ENTRY_TYPE_SHOWN[order.type as SpotOrderType],
      stopLoss: order.stopLossIntent,
      takeProfit: order.takeProfitIntent,
      originalStopLoss: order.stopLossIntent,
      setupId: order.setupId,
      setupType: order.setupType,
      restOfExecutionId,
      openedAt: new Date(),
    })
    .returning();
  if (waiting) broadcastStoredExecution(waiting);
};
