import type { PositionSide } from '@marketmind/types';
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, orders } from '../../db/schema';
import { getConfiguredLeverage, getPosition } from '../binance/binance-futures-client';
import { generateEntityId } from '../../utils/id';
import { logger } from '../../logging/logger';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { getWebSocketService } from '../websocket';
import type { UserStreamContext } from './types';
import { emitPositionOpenedToast } from './emit-position-toast';
import type { TrackedFill } from './fill-reports';
import { handleExitFill, type ExitBookedAs } from './handle-exit-fill';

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

export const handleUntrackedReduceFill = async (ctx: UserStreamContext, walletId: string, fill: UntrackedReduceFill): Promise<boolean> => {
  const { symbol, orderSide, orderId, avgPrice, lastFilledPrice, executedQty, realizedProfit, commission, isLiquidation } = fill;
  const rp = parseFloat(realizedProfit || '0');
  if (rp === 0) return false;

  const reducedSide: PositionSide = orderSide === 'BUY' ? 'SHORT' : 'LONG';
  const [oldestEntry, ...otherEntriesOnSide] = await db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.side, reducedSide),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.marketType, 'FUTURES')
      )
    )
    .orderBy(asc(tradeExecutions.openedAt), asc(tradeExecutions.createdAt), asc(tradeExecutions.id));

  if (!oldestEntry) {
    logger.warn({ walletId, symbol, orderId, rp }, '[FuturesUserStream] Untracked close fill — no opposite execution found, ignoring');
    return true;
  }

  await handleExitFill(ctx, walletId, oldestEntry, symbol, orderId, avgPrice, lastFilledPrice, executedQty, commission, false, false, false, isLiquidation, {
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

export async function handleManualOrderFill(
  ctx: UserStreamContext,
  walletId: string,
  symbol: string,
  orderSide: 'BUY' | 'SELL',
  orderId: number,
  avgPrice: string,
  lastFilledPrice: string,
  executedQty: string,
  openExecutionCount: number,
): Promise<void> {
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

  const [existingOpposite] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.side, oppositeDirection),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.marketType, 'FUTURES')
      )
    )
    .limit(1);

  if (existingOpposite) {
    logger.info({ symbol, orderId, direction, existingOpposite: existingOpposite.id }, '[FuturesUserStream] Skipped execution creation — reduce fill against existing opposite position');
    return;
  }

  // Race guard: position-sync (30s interval + on-reconnect) may have
  // already inserted an "unknown position" exec for this fill while
  // user-stream was processing it. Without this check the Portfolio
  // briefly displayed double exposure (handleManualOrderFill + sync
  // both inserted, summing qty). If a same-side open exec already
  // exists, position-sync owns the row and will keep it in sync; we
  // skip our insert.
  const [existingSameSide] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.side, direction),
        eq(tradeExecutions.status, 'open'),
        eq(tradeExecutions.marketType, 'FUTURES')
      )
    )
    .limit(1);

  if (existingSameSide) {
    logger.info(
      { symbol, orderId, direction, existingSameSide: existingSameSide.id },
      '[FuturesUserStream] Skipped execution creation — same-side open exec already exists (likely from position-sync)'
    );
    return;
  }

  const walletRow = await ctx.getCachedWallet(walletId);
  if (!walletRow) return;

  // Leverage and liquidation price are pulled separately:
  // - leverage from getConfiguredLeverage (accountInfoV3 lookup by
  //   symbol — doesn't depend on positionSide matching across V3
  //   endpoints, which can be out of sync immediately after a fill)
  // - liquidationPrice from getPosition (positionRisk has the live
  //   value once the position is opened)
  // Previously both came from getPosition, which delegated leverage
  // through a `${symbol}_${positionSide}` map lookup that fell back
  // to 1 whenever accountInfoV3 hadn't propagated the new position
  // yet. The chart's PnL% then read 1× and showed the raw notional
  // move (e.g. -0.07%) instead of the leveraged equivalent (-0.7%
  // for 10×).
  let manualLeverage = 1;
  let manualLiquidationPrice: string | undefined;
  const conn = ctx.connections.get(walletId);
  if (conn) {
    try {
      manualLeverage = await getConfiguredLeverage(conn.apiClient, symbol);
    } catch { /* best-effort */ }
    try {
      const pos = await getPosition(conn.apiClient, symbol);
      if (pos) {
        const lp = parseFloat(pos.liquidationPrice);
        if (Number.isFinite(lp)) manualLiquidationPrice = lp.toString();
      }
    } catch { /* best-effort */ }
  }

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
    leverage: manualLeverage,
    liquidationPrice: manualLiquidationPrice,
  });

  binancePriceStreamService.invalidateExecutionCache(symbol);

  const [insertedExec] = await db
    .select()
    .from(tradeExecutions)
    .where(eq(tradeExecutions.id, newExecutionId))
    .limit(1);

  const wsService = getWebSocketService();
  if (wsService && insertedExec) {
    wsService.emitPositionUpdate(walletId, insertedExec);
    wsService.emitOrderUpdate(walletId, {
      id: insertedExec.id,
      orderId: String(orderId),
      symbol,
      side: direction,
      status: 'open',
      entryPrice: fillPrice.toString(),
      quantity: fillQty.toString(),
    });

    // v1.6 Track F.4 — POSITION_OPENED toast for manual fills (orders
    // placed directly on Binance UI, not initiated from MarketMind).
    emitPositionOpenedToast(wsService, walletId, {
      executionId: insertedExec.id,
      symbol,
      side: direction,
      entryPrice: fillPrice,
      quantity: fillQty,
      source: 'MANUAL_FILL',
    });
  }

  logger.info({ symbol, orderId, direction, fillPrice, fillQty, executionId: newExecutionId }, '[FuturesUserStream] Created tradeExecution for manual order fill + emitted WS');
}
