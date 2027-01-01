import { and, eq } from 'drizzle-orm';
import { orders, tradeExecutions, type NewOrder, type NewTradeExecution } from '../../../db/schema';
import { findOpenExecutionId } from '../../../services/executions/open-executions';
import { broadcastStoredExecution } from '../../../services/executions/stored-execution-broadcast';
import { oppositeOf, toPositionSide } from '../../../services/trading/paper-fill';
import { generateEntityId } from '../../../utils/id';
import { heldSideOf, type LiveOrder } from './live-order';

type AnsweredOrder = Pick<NewOrder,
  'orderId' | 'symbol' | 'side' | 'type' | 'price' | 'origQty' | 'executedQty' | 'status' | 'timeInForce' | 'time' | 'updateTime'>;

type EntryOfTheOrder = Pick<NewTradeExecution, 'entryPrice' | 'limitEntryPrice' | 'quantity' | 'entryOrderId' | 'entryOrderType' | 'status'>
  & Partial<Pick<NewTradeExecution, 'id' | 'stopLoss' | 'takeProfit' | 'originalStopLoss'>>;

interface WaitingEntry {
  orderId: string;
  price: string;
  quantity: string;
  entryOrderType: 'LIMIT' | 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';
}

export const storeOrder = async ({ db, userId, order, sentLevels, requestedProtection }: LiveOrder, answered: AnsweredOrder): Promise<void> => {
  await db.insert(orders).values({
    ...answered,
    userId,
    walletId: order.walletId,
    setupId: order.setupId,
    setupType: order.setupType,
    marketType: order.marketType,
    reduceOnly: order.reduceOnly,
    stopLossIntent: sentLevels.stopLoss,
    takeProfitIntent: sentLevels.takeProfit,
    protectionMode: requestedProtection,
  });
};

export const storeEntry = async ({ db, userId, order, leverage }: LiveOrder, entry: EntryOfTheOrder): Promise<void> => {
  const [stored] = await db
    .insert(tradeExecutions)
    .values({
      id: generateEntityId(),
      userId,
      walletId: order.walletId,
      symbol: order.symbol,
      side: toPositionSide(order.side),
      marketType: order.marketType,
      openedAt: new Date(),
      leverage,
      ...entry,
    })
    .returning();
  if (stored) broadcastStoredExecution(stored);
};

export const storeWaitingEntry = async (live: LiveOrder, { orderId, price, quantity, entryOrderType }: WaitingEntry): Promise<void> => {
  const { db, order, attachedLevels } = live;
  const oppositeId = await findOpenExecutionId(db, heldSideOf(order, oppositeOf(toPositionSide(order.side))));

  if (oppositeId) {
    await db.update(orders).set({ reduceOnly: true }).where(and(eq(orders.walletId, order.walletId), eq(orders.orderId, orderId)));
    return;
  }

  await storeEntry(live, {
    entryPrice: price,
    limitEntryPrice: price,
    quantity,
    entryOrderId: orderId,
    entryOrderType,
    status: 'pending',
    stopLoss: attachedLevels.stopLoss,
    takeProfit: attachedLevels.takeProfit,
    originalStopLoss: attachedLevels.stopLoss,
  });
};
