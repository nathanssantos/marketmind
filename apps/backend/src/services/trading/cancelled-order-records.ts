import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions } from '../../db/schema';
import { getWebSocketService } from '../websocket';

interface OrderOfWallet {
  walletId: string;
  orderId: string;
}

export const markOrderCancelled = async ({ walletId, orderId }: OrderOfWallet): Promise<void> => {
  await db
    .update(orders)
    .set({ status: 'CANCELED', updateTime: Date.now() })
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, orderId)));
};

export const cancelPendingEntriesOf = async ({ walletId, orderId }: OrderOfWallet): Promise<void> => {
  const cancelled = await db
    .update(tradeExecutions)
    .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.entryOrderId, orderId), eq(tradeExecutions.status, 'pending')))
    .returning();

  const wsService = getWebSocketService();
  if (!wsService) return;
  wsService.emitOrderCancelled(walletId, orderId);
  for (const execution of cancelled) {
    wsService.emitOrderUpdate(walletId, { id: execution.id, status: 'cancelled' });
    wsService.emitPositionUpdate(walletId, execution);
  }
};
