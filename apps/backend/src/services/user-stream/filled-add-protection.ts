import type { PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { orders, type TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { moveProtectionToTheTicket, placeIndependentProtectionOfAdd } from '../trading/position-add-protection';
import { emitEntryProtectionFailures } from './entry-protection-alert';
import type { UserStreamContext } from './types';

export interface FilledPositionAdd {
  ctx: UserStreamContext;
  walletId: string;
  positionId: string;
  userId: string;
  symbol: string;
  side: PositionSide;
  addOrderId: string;
  addedQuantity: number;
  levelsForThePosition: Pick<TradeExecution, 'stopLoss' | 'takeProfit'> | null;
}

export const applyTicketProtectionOfFilledAdd = async (add: FilledPositionAdd): Promise<void> => {
  const { ctx, walletId, positionId, symbol, addOrderId, levelsForThePosition } = add;

  if (levelsForThePosition) {
    const { stopLoss, takeProfit } = levelsForThePosition;
    await moveProtectionToTheTicket({ ctx, walletId, symbol, positionId, stopLoss, takeProfit });
  }

  const [addOrder] = await db
    .select({ protectionMode: orders.protectionMode, stopLossIntent: orders.stopLossIntent, takeProfitIntent: orders.takeProfitIntent })
    .from(orders)
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, addOrderId)))
    .limit(1);
  if (addOrder?.protectionMode !== 'INDEPENDENT') return;

  const wallet = await ctx.getCachedWallet(walletId);
  if (!wallet) {
    logger.error({ walletId, positionId, addOrderId }, '[FuturesUserStream] Add filled but its wallet could not be loaded, protection not placed');
    return;
  }

  const failures = await placeIndependentProtectionOfAdd({
    wallet,
    userId: add.userId,
    symbol,
    side: add.side,
    addedQuantity: add.addedQuantity,
    stopLoss: addOrder.stopLossIntent,
    takeProfit: addOrder.takeProfitIntent,
  });
  emitEntryProtectionFailures({ walletId, positionId, symbol, failures });
};
