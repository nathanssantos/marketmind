import type { PositionSide, ProtectionMode } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type Wallet } from '../../db/schema';
import type { UserStreamContext } from '../user-stream/types';
import { placeEntryProtection } from './entry-protection';

interface ProtectionLevels {
  stopLoss?: string | null;
  takeProfit?: string | null;
}

export interface IndependentProtectionOfPositionAdd extends ProtectionLevels {
  wallet: Wallet;
  userId: string;
  symbol: string;
  side: PositionSide;
  addedQuantity: number;
}

export interface TicketProtectionOfPositionAdd extends IndependentProtectionOfPositionAdd {
  positionId: string;
  protectionMode: ProtectionMode;
}

export interface LevelsOfTheTicket extends ProtectionLevels {
  ctx: Pick<UserStreamContext, 'scheduleDebouncedSlTpUpdate'>;
  walletId: string;
  symbol: string;
  positionId: string;
}

export const moveProtectionToTheTicket = async ({ ctx, walletId, symbol, positionId, stopLoss, takeProfit }: LevelsOfTheTicket): Promise<void> => {
  if (!stopLoss && !takeProfit) return;

  const [position] = await db
    .select({ stopLoss: tradeExecutions.stopLoss, takeProfit: tradeExecutions.takeProfit })
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.id, positionId), eq(tradeExecutions.status, 'open')))
    .limit(1);
  if (!position) return;

  ctx.scheduleDebouncedSlTpUpdate(positionId, walletId, symbol, {
    sizeIncreased: true,
    legPrices: {
      ...(stopLoss ? { stopLoss, stopLossBefore: position.stopLoss } : {}),
      ...(takeProfit ? { takeProfit, takeProfitBefore: position.takeProfit } : {}),
    },
  });
};

export const placeIndependentProtectionOfAdd = async (add: IndependentProtectionOfPositionAdd): Promise<string[]> => {
  const protection = await placeEntryProtection({
    wallet: add.wallet,
    userId: add.userId,
    symbol: add.symbol,
    side: add.side,
    quantity: add.addedQuantity,
    marketType: 'FUTURES',
    stopLoss: add.stopLoss,
    takeProfit: add.takeProfit,
    protectionMode: 'INDEPENDENT',
  });
  return protection.errors;
};

export const applyTicketProtectionToPositionAdd = async (add: TicketProtectionOfPositionAdd): Promise<string[]> => {
  if (add.protectionMode === 'INDEPENDENT') return placeIndependentProtectionOfAdd(add);

  const { wallet, symbol, positionId, stopLoss, takeProfit } = add;
  const { binanceFuturesUserStreamService: ctx } = await import('../binance/binance-futures-user-stream');
  await ctx.withPyramidLock(wallet.id, symbol, () => moveProtectionToTheTicket({ ctx, walletId: wallet.id, symbol, positionId, stopLoss, takeProfit }));
  return [];
};
