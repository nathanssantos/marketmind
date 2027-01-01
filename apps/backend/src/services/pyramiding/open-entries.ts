import type { PositionSide } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';

interface WalletOwner {
  userId: string;
  walletId: string;
}

interface PositionOwner extends WalletOwner {
  symbol: string;
  direction: PositionSide;
}

export const openTradesOfWallet = ({ userId, walletId }: WalletOwner): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.userId, userId), eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.status, 'open')));

export const openEntriesOfPosition = ({ userId, walletId, symbol, direction }: PositionOwner): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.userId, userId),
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.side, direction),
        eq(tradeExecutions.status, 'open')
      )
    );
