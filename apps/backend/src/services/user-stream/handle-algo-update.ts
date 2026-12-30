import { and, eq, inArray, or } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions } from '../../db/schema';
import { getOrderEntryFee, getPosition } from '../binance-futures-client';
import { logHandlerAction } from '../binance-event-logger';
import { logger, serializeError } from '../logger';
import { binancePriceStreamService } from '../binance-price-stream';
import { broadcastStoredExecution } from '../stored-execution-broadcast';
import { getWebSocketService } from '../websocket';
import { takeReportOfEntryInDoubt } from '../trading/entry-in-doubt';
import type { UserStreamContext, FuturesAlgoOrderUpdate } from './types';
import { cancelExchangeOrder } from './cancel-exchange-orders';
import { waitForEntryMove } from './entry-move';
import { ALGO_FILL_CHECK_DELAY_MS, rememberExecutionOfTriggeredAlgo } from './exit-order-memory';
import { handleTriggeredEntry } from './handle-triggered-entry';
import { announceEntryNotFilled, announceRefusedLeg, findOpenTradeHoldingOrder } from './refused-order-notice';

const STATUSES_BEFORE_THE_END: ReadonlySet<FuturesAlgoOrderUpdate['o']['X']> = new Set(['NEW', 'TRIGGERING', 'TRIGGERED']);

const storeEntryFillDetailsFromExchange = async (
  ctx: UserStreamContext,
  walletId: string,
  algoData: FuturesAlgoOrderUpdate['o'],
): Promise<void> => {
  const apiClient = ctx.connections.get(walletId)?.apiClient;
  if (!apiClient) return;

  const { s: symbol, aid: algoId, ai: filledOrderId } = algoData;

  const [entryExecution] = await db
    .select({ id: tradeExecutions.id })
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.marketType, 'FUTURES'),
        eq(tradeExecutions.entryOrderId, String(algoId)),
        inArray(tradeExecutions.status, ['pending', 'open'])
      )
    )
    .limit(1);

  if (!entryExecution) return;

  const [entryFill, exchangePosition] = await Promise.all([
    filledOrderId ? getOrderEntryFee(apiClient, symbol, filledOrderId) : null,
    getPosition(apiClient, symbol).catch(() => null),
  ]);

  const exchangeBreakEven = parseFloat(exchangePosition?.breakEvenPrice ?? '0');
  const exchangeLiquidation = parseFloat(exchangePosition?.liquidationPrice ?? '');
  const fillDetails = {
    ...(entryFill ? { entryFee: entryFill.entryFee.toString(), commissionAsset: entryFill.commissionAsset } : {}),
    ...(exchangeBreakEven > 0 ? { breakevenPrice: exchangeBreakEven.toString() } : {}),
    ...(Number.isFinite(exchangeLiquidation) ? { liquidationPrice: exchangeLiquidation.toString() } : {}),
  };

  if (Object.keys(fillDetails).length === 0) return;

  const [updatedExecution] = await db
    .update(tradeExecutions)
    .set({ ...fillDetails, updatedAt: new Date() })
    .where(eq(tradeExecutions.id, entryExecution.id))
    .returning();

  if (updatedExecution) broadcastStoredExecution(updatedExecution);
};

export async function handleAlgoOrderUpdate(
  ctx: UserStreamContext,
  walletId: string,
  event: FuturesAlgoOrderUpdate
): Promise<void> {
  const { o: algoData } = event;
  const { s: symbol, aid: algoId, X: status, o: orderType, ps: positionSide } = algoData;

  logger.info(
    {
      walletId,
      symbol,
      algoId,
      status,
      orderType,
      positionSide,
    },
    '[FuturesUserStream] Algo order update received'
  );
  logHandlerAction({
    handler: 'algo-update',
    walletId,
    orderId: algoId,
    action: 'received',
    extra: { symbol, status, orderType, positionSide },
  });
  await waitForEntryMove({ walletId, symbol, orderId: String(algoId), clientOrderId: algoData.caid });
  if (STATUSES_BEFORE_THE_END.has(status)) {
    await takeReportOfEntryInDoubt({ walletId, orderId: String(algoId), clientOrderId: algoData.caid, isStillResting: status !== 'TRIGGERED', isConditional: true });
  }

  if (status === 'REJECTED' || status === 'EXPIRED') {
    const orderId = String(algoId);
    const [cancelledEntry] = await db
      .update(tradeExecutions)
      .set({ status: 'cancelled', pnl: '0', pnlPercent: '0', fees: '0', entryFee: '0', exitFee: '0', updatedAt: new Date() })
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.status, 'pending'),
          eq(tradeExecutions.entryOrderId, orderId)
        )
      )
      .returning({ side: tradeExecutions.side });
    getWebSocketService()?.emitPositionUpdate(walletId, { id: orderId, status: 'cancelled' });

    const executedQuantity = parseFloat(algoData.aq) || 0;
    if (cancelledEntry) {
      logger.warn({ walletId, symbol, algoId, status, executedQuantity }, '[FuturesUserStream] Algo entry order rejected/expired — pending execution cancelled');
      if (executedQuantity === 0) announceEntryNotFilled({ walletId, symbol, side: cancelledEntry.side, orderId, outcome: status });
      return;
    }

    const holder = await findOpenTradeHoldingOrder({ walletId, symbol, orderId });
    logger.warn({ walletId, symbol, algoId, status, executionId: holder?.execution.id, field: holder?.field }, '[FuturesUserStream] Algo order rejected/expired');
    if (holder) announceRefusedLeg({ walletId, ...holder, orderId });
    return;
  }

  // Mirror the algo's terminal state into the regular `orders` table row
  // for the same orderId. Without this, the row stays at NEW after the
  // algo fires/cancels and the periodic `OrderSync` sweep sees it as
  // stale, queries `getOrder()` on a regular-orders endpoint (which
  // doesn't know about algo IDs), gets "Order does not exist", and stamps
  // the row EXPIRED. That EXPIRED status propagates to the renderer via
  // `order:update` and shows a false "Order expired" toast on what was
  // actually a successful TRIGGERED+FILLED stop-loss or take-profit.
  if (status === 'FINISHED' || status === 'CANCELED') {
    try {
      const newOrderStatus = status === 'FINISHED' ? 'FILLED' : 'CANCELED';
      const updated = await db
        .update(orders)
        .set({ status: newOrderStatus, updateTime: Date.now() })
        .where(and(eq(orders.walletId, walletId), eq(orders.orderId, String(algoId))))
        .returning();
      if (updated.length > 0) {
        const wsServiceForAlgo = getWebSocketService();
        if (wsServiceForAlgo) {
          if (status === 'CANCELED') {
            wsServiceForAlgo.emitOrderCancelled(walletId, String(algoId));
          } else {
            wsServiceForAlgo.emitOrderUpdate(walletId, updated[0]);
          }
        }
      }
    } catch (err) {
      logger.warn(
        { walletId, symbol, algoId, status, error: serializeError(err) },
        '[FuturesUserStream] Failed to mirror algo terminal status into orders table',
      );
    }
  }

  if (status === 'FINISHED') {
    try {
      await storeEntryFillDetailsFromExchange(ctx, walletId, algoData);
    } catch (err) {
      logger.warn(
        { walletId, symbol, algoId, error: serializeError(err) },
        '[FuturesUserStream] Failed to store entry fee and break-even of a finished algo entry',
      );
    }
  }

  if (status !== 'TRIGGERED') {
    return;
  }

  try {
    const [pendingEntryExecution] = await db
      .select()
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.status, 'pending'),
          eq(tradeExecutions.marketType, 'FUTURES'),
          eq(tradeExecutions.entryOrderId, String(algoId))
        )
      )
      .limit(1);

    if (pendingEntryExecution) {
      await handleTriggeredEntry({ ctx, walletId, symbol, algoId: String(algoId), pendingExecutionId: pendingEntryExecution.id });
      return;
    }

    const algoOpenExecutions = await db
      .select()
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, walletId),
          eq(tradeExecutions.symbol, symbol),
          eq(tradeExecutions.status, 'open'),
          eq(tradeExecutions.marketType, 'FUTURES')
        )
      );

    const algoIdStr = String(algoId);
    const executionByAlgoId = algoOpenExecutions.find(e =>
      e.stopLossAlgoId === algoIdStr ||
      e.stopLossOrderId === algoIdStr ||
      e.takeProfitAlgoId === algoIdStr ||
      e.takeProfitOrderId === algoIdStr
    );

    const execution = executionByAlgoId ?? algoOpenExecutions[0];

    if (!execution) {
      logger.warn({ walletId, symbol, algoId, openCount: algoOpenExecutions.length }, '[FuturesUserStream] No open execution found for algo order');
      return;
    }

    const isSLOrder = execution.stopLossAlgoId === algoIdStr || execution.stopLossOrderId === algoIdStr;
    const isTPOrder = execution.takeProfitAlgoId === algoIdStr || execution.takeProfitOrderId === algoIdStr;

    if (!isSLOrder && !isTPOrder) {
      logger.trace(
        { walletId, symbol, algoId, stopLossAlgoId: execution.stopLossAlgoId, takeProfitAlgoId: execution.takeProfitAlgoId },
        '[FuturesUserStream] Algo order not recognized as SL or TP for this execution'
      );
      return;
    }

    rememberExecutionOfTriggeredAlgo(walletId, algoIdStr, execution.id);

    const oppositeAlgoId = isSLOrder ? execution.takeProfitAlgoId : execution.stopLossAlgoId;
    const oppositeOrderId = isSLOrder ? execution.takeProfitOrderId : execution.stopLossOrderId;
    const oppositeIsAlgo = Boolean(oppositeAlgoId);
    const orderToCancel = oppositeIsAlgo ? oppositeAlgoId : oppositeOrderId;
    const exitReason = isSLOrder ? 'STOP_LOSS' : 'TAKE_PROFIT';

    logger.info(
      {
        executionId: execution.id,
        algoId,
        isSLOrder,
        isTPOrder,
        exitReason,
        orderToCancel,
      },
      `[FuturesUserStream] > Algo ${exitReason} order TRIGGERED`
    );

    const apiClient = ctx.connections.get(walletId)?.apiClient;

    if (orderToCancel && apiClient) {
      await cancelExchangeOrder(apiClient, { symbol, orderId: orderToCancel, isAlgo: oppositeIsAlgo });
    }

    const clearFields = isSLOrder
      ? { stopLossAlgoId: null, stopLossOrderId: null }
      : { takeProfitAlgoId: null, takeProfitOrderId: null };
    const stillNamesTheTriggeredOrder = isSLOrder
      ? or(eq(tradeExecutions.stopLossAlgoId, algoIdStr), eq(tradeExecutions.stopLossOrderId, algoIdStr))
      : or(eq(tradeExecutions.takeProfitAlgoId, algoIdStr), eq(tradeExecutions.takeProfitOrderId, algoIdStr));

    const [withExitReason] = await db
      .update(tradeExecutions)
      .set({
        exitReason,
        updatedAt: new Date(),
      })
      .where(eq(tradeExecutions.id, execution.id))
      .returning();
    const [withoutTheTriggeredOrder] = await db
      .update(tradeExecutions)
      .set({ ...clearFields, updatedAt: new Date() })
      .where(and(eq(tradeExecutions.id, execution.id), stillNamesTheTriggeredOrder))
      .returning();

    binancePriceStreamService.invalidateExecutionCache(symbol);

    const stored = withoutTheTriggeredOrder ?? withExitReason;
    if (stored) broadcastStoredExecution(stored);

    logger.info(
      {
        executionId: execution.id,
        clearedFields: Object.keys(clearFields),
        exitReason,
      },
      '[FuturesUserStream] Cleared triggered protection order IDs + emitted position update'
    );

    const executionId = execution.id;
    const executionSide = execution.side;
    const openedAt = execution.openedAt ? new Date(execution.openedAt).getTime() : execution.createdAt ? new Date(execution.createdAt).getTime() : 0;

    setTimeout(() => {
      void ctx.verifyAlgoFillProcessed(walletId, executionId, symbol, executionSide, openedAt, exitReason);
    }, ALGO_FILL_CHECK_DELAY_MS);
  } catch (error) {
    logger.error(
      {
        walletId,
        algoId,
        error: serializeError(error),
      },
      '[FuturesUserStream] Error handling algo order update'
    );
  }
}
