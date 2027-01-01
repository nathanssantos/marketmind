import type { MarketType, PositionSide } from '@marketmind/types';
import { and, eq, type SQL } from 'drizzle-orm';
import type { DatabaseType } from '../../db/client';
import { tradeExecutions, type TradeExecution } from '../../db/schema';

type Reader = Pick<DatabaseType, 'select'>;

interface OwnedWallet {
  walletId: string;
  userId: string;
}

export interface HeldSide {
  walletId: string;
  symbol: string;
  side: PositionSide;
  marketType: MarketType;
}

export const listOpenExecutions = (db: Reader, { walletId, userId }: OwnedWallet): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(and(eq(tradeExecutions.walletId, walletId), eq(tradeExecutions.userId, userId), eq(tradeExecutions.status, 'open')));

export const isOpenOnSide = ({ walletId, symbol, side, marketType }: HeldSide): SQL | undefined =>
  and(
    eq(tradeExecutions.walletId, walletId),
    eq(tradeExecutions.symbol, symbol),
    eq(tradeExecutions.side, side),
    eq(tradeExecutions.status, 'open'),
    eq(tradeExecutions.marketType, marketType),
  );

export const findOpenExecutionId = async (db: Reader, held: HeldSide): Promise<string | undefined> => {
  const [execution] = await db.select({ id: tradeExecutions.id }).from(tradeExecutions).where(isOpenOnSide(held)).limit(1);
  return execution?.id;
};
