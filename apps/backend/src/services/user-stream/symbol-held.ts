import type { FuturesPosition, PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { getPositions } from '../binance/binance-futures-client';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import { logger, serializeError } from '../../logging/logger';
import { sideOfPosition } from '../position-sync/position-sync-open-entries';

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

export type SymbolHolding = 'OPEN_TRADE' | 'ONLY_ON_THE_EXCHANGE' | 'NOT_READ' | 'FLAT';

export const readHoldingOf = async (target: SymbolOfAWallet): Promise<SymbolHolding> => {
  const { walletId, symbol } = target;
  try {
    if (await hasOpenTrade(target)) return 'OPEN_TRADE';
    return (await readPositionsOf(target)).length > 0 ? 'ONLY_ON_THE_EXCHANGE' : 'FLAT';
  } catch (error) {
    logger.warn({ walletId, symbol, error: serializeError(error) }, '[SymbolHeld] Position of the symbol not read - taken as still held');
    return 'NOT_READ';
  }
};

export const mayStillBeHeld = async (target: SymbolOfAWallet): Promise<boolean> => (await readHoldingOf(target)) !== 'FLAT';

export const isSideHeld = async ({ side, ...target }: SymbolOfAWallet & { side: PositionSide }): Promise<boolean> =>
  (await readPositionsOf(target)).some((position) => sideOfPosition(position) === side);
