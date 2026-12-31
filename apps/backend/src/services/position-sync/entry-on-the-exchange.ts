import type { USDMClient } from 'binance';
import { and, eq, ne } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { roundToDecimals } from '../../utils/formatters';
import { getPosition, getPositions } from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import { sideOfPosition } from './position-sync-open-entries';
import { sizeOnSide } from '../user-stream/fill-reports';

export const readSizeLeftOfEntry = async (client: USDMClient, { id, walletId, symbol, side }: TradeExecution): Promise<number> => {
  const otherEntries = await db
    .select({ quantity: tradeExecutions.quantity })
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, walletId),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.side, side),
      eq(tradeExecutions.status, 'open'),
      eq(tradeExecutions.marketType, 'FUTURES'),
      ne(tradeExecutions.id, id)
    ));
  const position = await getPosition(client, symbol);
  const sizeOfOtherEntries = otherEntries.reduce((sum, { quantity }) => sum + parseFloat(quantity), 0);
  return roundToDecimals(sizeOnSide(parseFloat(position?.positionAmt ?? '0'), side) - sizeOfOtherEntries);
};

export const isSideStillFlat = async (client: USDMClient, { id, walletId, symbol, side }: TradeExecution): Promise<boolean> => {
  try {
    const positions = await getPositions(client, { symbol, walletId });
    return !positions.some((position) => position.symbol === symbol && sideOfPosition(position) === side);
  } catch (error) {
    logger.warn({ walletId, symbol, side, executionId: id, error: serializeError(error) }, '[EntryOnTheExchange] Position not read again - the trade is not taken as gone');
    return false;
  }
};

export const closeEntryAsRead = (
  entryAsRead: TradeExecution,
  closingColumns: Partial<typeof tradeExecutions.$inferInsert>,
): Promise<TradeExecution | null> =>
  db.transaction(async (transaction) => {
    const [current] = await transaction
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.id, entryAsRead.id), eq(tradeExecutions.status, 'open')))
      .for('update');
    if (current?.quantity !== entryAsRead.quantity || current.entryPrice !== entryAsRead.entryPrice) return null;
    await transaction.update(tradeExecutions).set(closingColumns).where(eq(tradeExecutions.id, current.id));
    return current;
  });
