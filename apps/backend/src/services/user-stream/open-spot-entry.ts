import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { getWebSocketService } from '../websocket';

export interface SpotEntryFill {
  walletId: string;
  orderId: string;
  price: number;
  quantity?: number;
  fee?: { amount: number; asset: string };
}

export const openPendingSpotEntry = async ({ walletId, orderId, price, quantity, fee }: SpotEntryFill): Promise<TradeExecution | undefined> => {
  const now = new Date();
  const [opened] = await db
    .update(tradeExecutions)
    .set({
      status: 'open',
      entryPrice: price.toString(),
      ...(quantity === undefined ? {} : { quantity: quantity.toString() }),
      ...(fee ? { entryFee: fee.amount.toString(), commissionAsset: fee.asset } : {}),
      openedAt: now,
      updatedAt: now,
    })
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.entryOrderId, orderId), eq(tradeExecutions.status, 'pending')))
    .returning();
  if (opened) getWebSocketService()?.emitPositionUpdate(walletId, opened);
  return opened;
};
