import type { PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { and, asc, eq, type SQL } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, orders, type TradeExecution } from '../../db/schema';
import { getConfiguredLeverage, getPosition } from '../binance/binance-futures-client';
import { generateEntityId } from '../../utils/id';
import { logger } from '../../logging/logger';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { futuresExecutionsOfSymbol } from '../executions/futures-executions';
import { getWebSocketService } from '../websocket';
import type { UserStreamContext } from './types';
import { emitPositionOpenedToast } from './emit-position-toast';
import type { TrackedFill } from './fill-reports';
import { handleExitFill, type ExitBookedAs } from './handle-exit-fill';

const DEFAULT_LEVERAGE = 1;
const REDUCE_ORDER_EXIT: ExitBookedAs = { exitSource: 'MANUAL', exitReason: 'REDUCE_ORDER', toastSource: 'UNTRACKED_FILL' };

export interface UntrackedReduceFill {
  symbol: string;
  orderSide: 'BUY' | 'SELL';
  orderId: number;
  avgPrice: string;
  lastFilledPrice: string;
  executedQty: string;
  lastFilledQuantity: number;
  realizedProfit: string;
  commission: string;
  commissionAsset: string;
  filledAt: number;
  isLiquidation: boolean;
  trackedFill: TrackedFill | undefined;
}

interface SideOfSymbol {
  walletId: string;
  symbol: string;
  side: PositionSide;
}

const openOnSide = ({ walletId, symbol, side }: SideOfSymbol): SQL | undefined =>
  and(futuresExecutionsOfSymbol({ walletId, symbol, status: 'open' }), eq(tradeExecutions.side, side));

const findOpenIdOnSide = async (position: SideOfSymbol): Promise<string | undefined> => {
  const [open] = await db.select({ id: tradeExecutions.id }).from(tradeExecutions).where(openOnSide(position)).limit(1);
  return open?.id;
};

const readLeverageOr = async (fallback: number, apiClient: USDMClient, symbol: string): Promise<number> => {
  try {
    return await getConfiguredLeverage(apiClient, symbol);
  } catch {
    return fallback;
  }
};

const readLiquidationPrice = async (apiClient: USDMClient, symbol: string): Promise<string | undefined> => {
  try {
    const position = await getPosition(apiClient, symbol);
    const liquidationPrice = position ? parseFloat(position.liquidationPrice) : NaN;
    return Number.isFinite(liquidationPrice) ? liquidationPrice.toString() : undefined;
  } catch {
    return undefined;
  }
};

const announceOpenedEntry = (
  opened: TradeExecution,
  { orderId, fillPrice, fillQty }: { orderId: number; fillPrice: number; fillQty: number }
): void => {
  const wsService = getWebSocketService();
  if (!wsService) return;

  const { id: executionId, walletId, symbol, side } = opened;
  wsService.emitPositionUpdate(walletId, opened);
  wsService.emitOrderUpdate(walletId, {
    id: executionId,
    orderId: String(orderId),
    symbol,
    side,
    status: 'open',
    entryPrice: fillPrice.toString(),
    quantity: fillQty.toString(),
  });

  emitPositionOpenedToast(wsService, walletId, {
    executionId,
    symbol,
    side,
    entryPrice: fillPrice,
    quantity: fillQty,
    source: 'MANUAL_FILL',
  });
};

export const handleUntrackedReduceFill = async (ctx: UserStreamContext, walletId: string, fill: UntrackedReduceFill): Promise<boolean> => {
  const { symbol, orderSide, orderId, avgPrice, lastFilledPrice, executedQty, realizedProfit, commission, isLiquidation } = fill;
  const rp = parseFloat(realizedProfit || '0');
  if (rp === 0) return false;

  const reducedSide: PositionSide = orderSide === 'BUY' ? 'SHORT' : 'LONG';
  const [oldestEntry, ...otherEntriesOnSide] = await db
    .select()
    .from(tradeExecutions)
    .where(openOnSide({ walletId, symbol, side: reducedSide }))
    .orderBy(asc(tradeExecutions.openedAt), asc(tradeExecutions.createdAt), asc(tradeExecutions.id));

  if (!oldestEntry) {
    logger.warn({ walletId, symbol, orderId, rp }, '[FuturesUserStream] Untracked close fill — no opposite execution found, ignoring');
    return true;
  }

  await handleExitFill({
    ctx,
    walletId,
    execution: oldestEntry,
    symbol,
    orderId,
    avgPrice,
    lastFilledPrice,
    executedQty,
    commission,
    isStopOrder: false,
    isAlgoTriggerFill: false,
    isLiquidation,
    trackedFill: fill.trackedFill,
    fromOwnProtectionOrder: false,
    lastFilledQuantity: fill.lastFilledQuantity,
    commissionAsset: fill.commissionAsset,
    filledAt: fill.filledAt,
    otherEntriesOnSide,
    bookedAs: REDUCE_ORDER_EXIT,
  });
  return true;
};

interface ManualOrderFill {
  ctx: UserStreamContext;
  walletId: string;
  symbol: string;
  orderSide: 'BUY' | 'SELL';
  orderId: number;
  avgPrice: string;
  lastFilledPrice: string;
  executedQty: string;
  openExecutionCount: number;
}

export async function handleManualOrderFill({
  ctx,
  walletId,
  symbol,
  orderSide,
  orderId,
  avgPrice,
  lastFilledPrice,
  executedQty,
  openExecutionCount,
}: ManualOrderFill): Promise<void> {
  const [manualOrder] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.walletId, walletId), eq(orders.orderId, String(orderId))))
    .limit(1);

  if (!manualOrder) {
    logger.warn({ walletId, symbol, orderId, openCount: openExecutionCount }, '[FuturesUserStream] No open execution found');
    return;
  }

  if (manualOrder.reduceOnly) {
    logger.info({ walletId, symbol, orderId }, '[FuturesUserStream] Reduce-only fill with no open execution - nothing to open');
    return;
  }

  const direction: PositionSide = orderSide === 'BUY' ? 'LONG' : 'SHORT';
  const oppositeDirection = direction === 'LONG' ? 'SHORT' : 'LONG';
  const fillPrice = parseFloat(avgPrice || lastFilledPrice);
  const fillQty = parseFloat(executedQty || (manualOrder.origQty ?? '0'));

  const existingOpposite = await findOpenIdOnSide({ walletId, symbol, side: oppositeDirection });

  if (existingOpposite) {
    logger.info({ symbol, orderId, direction, existingOpposite }, '[FuturesUserStream] Skipped execution creation — reduce fill against existing opposite position');
    return;
  }

  const existingSameSide = await findOpenIdOnSide({ walletId, symbol, side: direction });

  if (existingSameSide) {
    logger.info(
      { symbol, orderId, direction, existingSameSide },
      '[FuturesUserStream] Skipped execution creation — same-side open exec already exists (likely from position-sync)'
    );
    return;
  }

  const walletRow = await ctx.getCachedWallet(walletId);
  if (!walletRow) return;

  const apiClient = ctx.connections.get(walletId)?.apiClient;
  const leverage = apiClient ? await readLeverageOr(DEFAULT_LEVERAGE, apiClient, symbol) : DEFAULT_LEVERAGE;
  const liquidationPrice = apiClient ? await readLiquidationPrice(apiClient, symbol) : undefined;

  const newExecutionId = generateEntityId();
  await db.insert(tradeExecutions).values({
    id: newExecutionId,
    userId: walletRow.userId,
    walletId,
    symbol,
    side: direction,
    entryOrderId: String(orderId),
    entryPrice: fillPrice.toString(),
    quantity: fillQty.toString(),
    status: 'open',
    openedAt: new Date(),
    entryOrderType: manualOrder.type === 'MARKET' ? 'MARKET' : 'LIMIT',
    marketType: 'FUTURES',
    leverage,
    liquidationPrice,
  });

  binancePriceStreamService.invalidateExecutionCache(symbol);

  const [insertedExec] = await db
    .select()
    .from(tradeExecutions)
    .where(eq(tradeExecutions.id, newExecutionId))
    .limit(1);

  if (insertedExec) announceOpenedEntry(insertedExec, { orderId, fillPrice, fillQty });

  logger.info({ symbol, orderId, direction, fillPrice, fillQty, executionId: newExecutionId }, '[FuturesUserStream] Created tradeExecution for manual order fill + emitted WS');
}
