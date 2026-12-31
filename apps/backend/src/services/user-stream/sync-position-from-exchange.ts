import type { FuturesPosition } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import { getPosition } from '../binance/binance-futures-client';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import type { PositionSyncOptions, ProtectionResize, UserStreamContext } from './types';

export interface PositionSyncRequest extends PositionSyncOptions {
  walletId: string;
  symbol: string;
  executionId: string;
  logContext: string;
}

interface PositionSize {
  quantity: number;
  entryPrice: number;
}

const QUANTITY_TOLERANCE = 1e-6;
const PRICE_TOLERANCE = 1e-8;

const RESIZES_PROTECTION: Record<ProtectionResize, (quantityChanged: boolean) => boolean> = {
  ON_ANY_CHANGE: () => true,
  ON_QUANTITY_CHANGE: (quantityChanged) => quantityChanged,
  NEVER: () => false,
};

const readOpenExecution = async (executionId: string): Promise<TradeExecution | null> => {
  const [execution] = await db.select().from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  return execution?.status === 'open' ? execution : null;
};

const countOpenExecutions = async (walletId: string, symbol: string): Promise<number> => {
  const openExecutions = await db.select().from(tradeExecutions).where(
    and(
      eq(tradeExecutions.walletId, walletId),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.status, 'open'),
    )
  );
  return openExecutions.length;
};

const storeReportedPosition = async (executionId: string, reported: PositionSize, position: FuturesPosition): Promise<void> => {
  const liquidationPrice = parseFloat(position.liquidationPrice);
  const [stored] = await db.update(tradeExecutions).set({
    quantity: reported.quantity.toString(),
    entryPrice: reported.entryPrice.toString(),
    ...(Number.isFinite(liquidationPrice) ? { liquidationPrice: liquidationPrice.toString() } : {}),
    updatedAt: new Date(),
  }).where(eq(tradeExecutions.id, executionId)).returning();
  if (stored) broadcastStoredExecution(stored);
};

const settleOnReportedPosition = async (ctx: UserStreamContext, request: PositionSyncRequest, position: FuturesPosition): Promise<boolean> => {
  const { walletId, symbol, executionId, logContext, protectionResize = 'ON_ANY_CHANGE' } = request;
  const reported: PositionSize = { quantity: Math.abs(parseFloat(position.positionAmt)), entryPrice: parseFloat(position.entryPrice) };
  if (reported.quantity === 0) return false;

  const execution = await readOpenExecution(executionId);
  if (!execution) return false;

  const openCount = await countOpenExecutions(walletId, symbol);
  if (openCount > 1) {
    logger.info({ executionId, symbol, openCount }, `[FuturesUserStream] ${logContext} — multiple open executions, skipping exchange sync to avoid qty overwrite`);
    return false;
  }

  const current: PositionSize = { quantity: parseFloat(execution.quantity), entryPrice: parseFloat(execution.entryPrice) };
  const quantityChanged = Math.abs(current.quantity - reported.quantity) >= QUANTITY_TOLERANCE;
  if (!quantityChanged && Math.abs(current.entryPrice - reported.entryPrice) < PRICE_TOLERANCE) {
    logger.trace({ executionId, symbol }, `[FuturesUserStream] ${logContext} — already in sync`);
    return false;
  }

  await storeReportedPosition(executionId, reported, position);

  if ((execution.stopLoss || execution.takeProfit) && RESIZES_PROTECTION[protectionResize](quantityChanged)) {
    ctx.scheduleDebouncedSlTpUpdate(executionId, walletId, symbol, { sizeIncreased: reported.quantity > current.quantity });
  }

  logger.info(
    { executionId, symbol, oldQty: current.quantity, newQty: reported.quantity, oldPrice: current.entryPrice, newPrice: reported.entryPrice },
    `[FuturesUserStream] ${logContext}`,
  );
  return true;
};

export const syncPositionWithExchange = async (ctx: UserStreamContext, request: PositionSyncRequest): Promise<boolean> => {
  const { walletId, symbol, executionId, logContext } = request;
  const connection = ctx.connections.get(walletId);
  if (!connection) return false;

  try {
    const position = await withinReadLimit(getPosition(connection.apiClient, symbol));
    return position ? await settleOnReportedPosition(ctx, request, position) : false;
  } catch (error) {
    logger.warn({ symbol, executionId, error: serializeError(error) }, `[FuturesUserStream] ${logContext} — exchange sync failed`);
    return false;
  }
};
