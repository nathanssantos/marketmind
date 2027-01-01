import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution } from '../../db/schema';
import { broadcastStoredExecution, tellTheScreen } from '../executions/stored-execution-broadcast';

export interface EndedOrder {
  walletId: string;
  orderId: string;
  status: string;
  executedQuantity: number;
}

interface StoredEnd {
  isOrderStored: boolean;
  cancelledEntries: TradeExecution[];
}

type OrderOfAWallet = Pick<EndedOrder, 'walletId' | 'orderId'>;

const pendingEntryOf = ({ walletId, orderId }: OrderOfAWallet) =>
  and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'pending'), eq(tradeExecutions.entryOrderId, orderId));

export const readPendingEntryOfOrder = async (order: OrderOfAWallet): Promise<TradeExecution | undefined> => {
  const [pending] = await db.select().from(tradeExecutions).where(pendingEntryOf(order)).limit(1);
  return pending;
};

export const storeEndOfOrder = async ({ walletId, orderId, status, executedQuantity }: EndedOrder): Promise<StoredEnd> => {
  const cancelledEntries = await db
    .update(tradeExecutions)
    .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
    .where(pendingEntryOf({ walletId, orderId }))
    .returning();
  const storedOrders = await db
    .update(orders)
    .set({ status, executedQty: executedQuantity.toString(), updateTime: Date.now() })
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, orderId)))
    .returning({ orderId: orders.orderId });
  return { isOrderStored: storedOrders.length > 0, cancelledEntries };
};

export const announceEndOfOrder = ({ walletId, orderId }: OrderOfAWallet, cancelledEntries: TradeExecution[]): void => {
  tellTheScreen(walletId, (socket) => {
    socket.emitOrderCancelled(walletId, orderId);
    for (const { id } of cancelledEntries) socket.emitOrderUpdate(walletId, { id, status: 'cancelled' });
  });
  for (const entry of cancelledEntries) broadcastStoredExecution(entry);
};

export const endConditionalOrder = async (order: EndedOrder): Promise<TradeExecution | undefined> => {
  const { isOrderStored, cancelledEntries } = await storeEndOfOrder(order);
  if (isOrderStored || cancelledEntries.length > 0) announceEndOfOrder(order, cancelledEntries);
  return cancelledEntries[0];
};
