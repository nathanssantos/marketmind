import type { FuturesPosition, PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type NewTradeExecution, type TradeExecution, type Wallet } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { generateIdSuffix } from '../../utils/id';
import { toStoredAmount } from '../../utils/stored-decimals';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { getWebSocketService } from '../websocket';
import { processIntentOrderForAdoptedPosition } from './position-sync-helpers';
import { sideOfPosition } from './position-sync-open-entries';

const storeUnlessTheSideIsOpen = (
  entry: NewTradeExecution & { side: PositionSide },
): Promise<{ adopted: TradeExecution | null; alreadyOpen: string | null }> =>
  db.transaction(async (transaction) => {
    const { walletId, symbol, side } = entry;
    const lockName = `adoption:${walletId}:${symbol}`;
    await transaction.execute(sql`select pg_advisory_xact_lock(hashtext(${lockName}))`);
    const [open] = await transaction
      .select({ id: tradeExecutions.id })
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.side, side),
          eq(tradeExecutions.status, 'open'),
          eq(tradeExecutions.marketType, 'FUTURES'),
        ),
      )
      .limit(1);
    if (open) return { adopted: null, alreadyOpen: open.id };
    const [adopted] = await transaction.insert(tradeExecutions).values(entry).returning();
    return { adopted: adopted ?? null, alreadyOpen: null };
  });

export const adoptUnknownPosition = async ({ wallet, client, position }: { wallet: Wallet; client: USDMClient; position: FuturesPosition }): Promise<void> => {
  const { symbol } = position;
  const side = sideOfPosition(position);
  const positionAmt = parseFloat(position.positionAmt);
  const entryPrice = parseFloat(position.entryPrice);
  const notionalValue = Math.abs(positionAmt * entryPrice);
  const executionId = `exec-${Date.now()}-${generateIdSuffix()}`;

  try {
    const { adopted, alreadyOpen } = await storeUnlessTheSideIsOpen({
      id: executionId,
      userId: wallet.userId,
      walletId: wallet.id,
      symbol,
      side,
      entryPrice: entryPrice.toString(),
      quantity: toStoredAmount(Math.abs(positionAmt)),
      openedAt: new Date(),
      status: 'open',
      entryOrderType: 'MARKET',
      marketType: 'FUTURES',
      leverage: position.leverage || 1,
      highestPriceSinceEntry: entryPrice.toString(),
      lowestPriceSinceEntry: entryPrice.toString(),
      exitSource: 'MANUAL',
    });
    if (!adopted) {
      logger.info({ walletId: wallet.id, symbol, side, existing: alreadyOpen }, '[PositionSync] Skipped unknown-position insert — the side was stored as open meanwhile');
      return;
    }
    broadcastStoredExecution(adopted);

    logger.info(
      { walletId: wallet.id, symbol, executionId, side, positionAmt, entryPrice, notionalValue: notionalValue.toFixed(2) },
      '[PositionSync] Adopted unknown position into DB'
    );

    getWebSocketService()?.emitRiskAlert(wallet.id, {
      type: 'UNKNOWN_POSITION',
      level: 'warning',
      symbol,
      message: `Unknown position adopted: ${symbol} ${side} ${Math.abs(positionAmt)} qty ($${notionalValue.toFixed(2)}) - now tracked as ${executionId}.`,
      data: {
        positionAmt: position.positionAmt,
        entryPrice: position.entryPrice,
        unrealizedPnl: position.unrealizedPnl,
        leverage: position.leverage,
        marginType: position.marginType,
        executionId,
      },
      timestamp: Date.now(),
    });

    await processIntentOrderForAdoptedPosition({
      wallet,
      walletId: wallet.id,
      client,
      symbol,
      side,
      positionAmt,
      positionSide: position.positionSide,
      executionId,
    });
  } catch (adoptError) {
    logger.error(
      { walletId: wallet.id, symbol, positionAmt, error: serializeError(adoptError) },
      '[PositionSync] Failed to adopt unknown position'
    );
  }
};
