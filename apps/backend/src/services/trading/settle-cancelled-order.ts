import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type Wallet } from '../../db/schema';
import { getWebSocketService } from '../websocket';
import { settleCancelledLiveEntry } from './cancelled-live-entry';

export interface CancelledOrder {
  wallet: Wallet;
  symbol: string;
  orderId: string;
  isConditional: boolean;
}

export const settleCancelledOrder = async ({ wallet, symbol, orderId, isConditional }: CancelledOrder): Promise<void> => {
  const walletId = wallet.id;
  const settlement = isConditional ? 'NO_PENDING_ENTRY' : await settleCancelledLiveEntry({ wallet, symbol, orderId });
  if (settlement !== 'NO_PENDING_ENTRY') return;

  await db
    .update(orders)
    .set({ status: 'CANCELED', updateTime: Date.now() })
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, orderId)));
  const cancelledEntries = await db
    .update(tradeExecutions)
    .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.entryOrderId, orderId), eq(tradeExecutions.status, 'pending')))
    .returning();

  const wsService = getWebSocketService();
  if (!wsService) return;
  wsService.emitOrderCancelled(walletId, orderId);
  for (const entry of cancelledEntries) {
    wsService.emitOrderUpdate(walletId, { id: entry.id, status: 'cancelled' });
    wsService.emitPositionUpdate(walletId, entry);
  }
};
