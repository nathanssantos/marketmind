import type { FuturesPosition, PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { getPositions } from '../binance-futures-client';
import { withinReadLimit } from '../bounded-exchange-call';
import { logger, serializeError } from '../logger';
import { sideOfPosition } from '../position-sync-open-entries';

interface SymbolOfAWallet {
  apiClient: USDMClient;
  walletId: string;
  symbol: string;
}

const readPositionsOf = ({ apiClient, walletId, symbol }: SymbolOfAWallet): Promise<FuturesPosition[]> =>
  withinReadLimit(getPositions(apiClient, { symbol, walletId }));

const hasOpenTrade = async ({ walletId, symbol }: SymbolOfAWallet): Promise<boolean> => {
  const openTrades = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.marketType, 'FUTURES'),
      ),
    )
    .limit(1);
  return openTrades.length > 0;
};

export const mayStillBeHeld = async (target: SymbolOfAWallet): Promise<boolean> => {
  const { walletId, symbol } = target;
  try {
    return await hasOpenTrade(target) || (await readPositionsOf(target)).length > 0;
  } catch (error) {
    logger.warn({ walletId, symbol, error: serializeError(error) }, '[SymbolHeld] Position of the symbol not read - taken as still held');
    return true;
  }
};

export const isSideHeld = async ({ side, ...target }: SymbolOfAWallet & { side: PositionSide }): Promise<boolean> =>
  (await readPositionsOf(target)).some((position) => sideOfPosition(position) === side);
