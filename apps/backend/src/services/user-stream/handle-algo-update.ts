import { and, eq, inArray, or } from 'drizzle-orm';
import { db } from '../../db';
import { orders, tradeExecutions, type TradeExecution } from '../../db/schema';
import { getOrderEntryFee, getPosition } from '../binance/binance-futures-client';
import { logHandlerAction } from '../binance/binance-event-logger';
import { logger, serializeError } from '../../logging/logger';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { futuresExecutionsOfSymbol } from '../executions/futures-executions';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { getWebSocketService } from '../websocket';
import { takeReportOfEntryInDoubt } from '../trading/entry-in-doubt';
import type { ProtectionLeg } from '../trading/entry-protection';
import type { UserStreamContext, FuturesAlgoOrderUpdate } from './types';
import { cancelExchangeOrder } from './cancel-exchange-orders';
import { followCancelledProtection } from './cancelled-protection';
import { endConditionalOrder } from './ended-order';
import { waitForEntryMove } from './entry-move';
import { ALGO_FILL_CHECK_DELAY_MS, rememberExecutionOfTriggeredAlgo } from './exit-order-memory';
import { handleTriggeredEntry } from './handle-triggered-entry';
import { announceEntryNotFilled, announceRefusedLeg, findOpenTradeHoldingOrder } from './refused-order-notice';

type AlgoOrder = FuturesAlgoOrderUpdate['o'];

interface AlgoReport {
  ctx: UserStreamContext;
  walletId: string;
  order: AlgoOrder;
}

const STATUSES_BEFORE_THE_END: ReadonlySet<AlgoOrder['X']> = new Set(['NEW', 'TRIGGERING', 'TRIGGERED']);

const feeOfTheEntry = ({ entryFee, totalQty }: { entryFee: number; totalQty: number }, entryQuantity: number): number =>
  totalQty > entryQuantity ? (entryFee * entryQuantity) / totalQty : entryFee;

const storeEntryFillDetailsFromExchange = async (
  ctx: UserStreamContext,
  walletId: string,
  algoData: AlgoOrder,
): Promise<void> => {
  const apiClient = ctx.connections.get(walletId)?.apiClient;
  if (!apiClient) return;

  const { s: symbol, aid: algoId, ai: filledOrderId } = algoData;

  const [entryExecution] = await db
    .select({ id: tradeExecutions.id, quantity: tradeExecutions.quantity })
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
    ...(entryFill ? { entryFee: feeOfTheEntry(entryFill, parseFloat(entryExecution.quantity)).toString(), commissionAsset: entryFill.commissionAsset } : {}),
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

const logReceivedReport = (walletId: string, { s: symbol, aid: algoId, X: status, o: orderType, ps: positionSide }: AlgoOrder): void => {
  logger.info({ walletId, symbol, algoId, status, orderType, positionSide }, '[FuturesUserStream] Algo order update received');
  logHandlerAction({
    handler: 'algo-update',
    walletId,
    orderId: algoId,
    action: 'received',
    extra: { symbol, status, orderType, positionSide },
  });
};

const settleRefusedAlgo = async ({ walletId, order }: AlgoReport, status: 'REJECTED' | 'EXPIRED'): Promise<void> => {
  const { s: symbol, aid: algoId } = order;
  const orderId = String(algoId);
  const executedQuantity = parseFloat(order.aq) || 0;
  const cancelledEntry = await endConditionalOrder({ walletId, orderId, status, executedQuantity });
  if (cancelledEntry) {
    logger.warn({ walletId, symbol, algoId, status, executedQuantity }, '[FuturesUserStream] Algo entry order rejected/expired — pending execution cancelled');
    if (executedQuantity === 0) announceEntryNotFilled({ walletId, symbol, side: cancelledEntry.side, orderId, outcome: status });
    return;
  }

  const holder = await findOpenTradeHoldingOrder({ walletId, symbol, orderId });
  logger.warn({ walletId, symbol, algoId, status, executionId: holder?.execution.id, field: holder?.field }, '[FuturesUserStream] Algo order rejected/expired');
  if (holder) announceRefusedLeg({ walletId, ...holder, orderId });
};

const settleCancelledAlgo = async ({ ctx, walletId, order }: AlgoReport): Promise<void> => {
  const { s: symbol, aid: algoId, X: status } = order;
  const orderId = String(algoId);
  try {
    await endConditionalOrder({ walletId, orderId, status, executedQuantity: parseFloat(order.aq) || 0 });
  } catch (err) {
    logger.warn(
      { walletId, symbol, algoId, status, error: serializeError(err) },
      '[FuturesUserStream] Failed to store the end of a cancelled algo order',
    );
  }
  await followCancelledProtection({ ctx, walletId, symbol, orderId });
};

const markStoredOrderFilled = async ({ walletId, order }: AlgoReport): Promise<void> => {
  const { s: symbol, aid: algoId, X: status } = order;
  try {
    const [filled] = await db
      .update(orders)
      .set({ status: 'FILLED', updateTime: Date.now() })
      .where(and(eq(orders.walletId, walletId), eq(orders.orderId, String(algoId))))
      .returning();
    if (filled) getWebSocketService()?.emitOrderUpdate(walletId, filled);
  } catch (err) {
    logger.warn(
      { walletId, symbol, algoId, status, error: serializeError(err) },
      '[FuturesUserStream] Failed to mirror algo terminal status into orders table',
    );
  }
};

const settleFinishedAlgo = async (report: AlgoReport): Promise<void> => {
  await markStoredOrderFilled(report);

  const { ctx, walletId, order } = report;
  try {
    await storeEntryFillDetailsFromExchange(ctx, walletId, order);
  } catch (err) {
    logger.warn(
      { walletId, symbol: order.s, algoId: order.aid, error: serializeError(err) },
      '[FuturesUserStream] Failed to store entry fee and break-even of a finished algo entry',
    );
  }
};

const readPendingEntryIdOfAlgo = async ({ walletId, order }: AlgoReport): Promise<string | undefined> => {
  const [pendingEntry] = await db
    .select()
    .from(tradeExecutions)
    .where(and(
      futuresExecutionsOfSymbol({ walletId, symbol: order.s, status: 'pending' }),
      eq(tradeExecutions.entryOrderId, String(order.aid)),
    ))
    .limit(1);
  return pendingEntry?.id;
};

const storeTriggeredLeg = async ({ order }: AlgoReport, { id: executionId, symbol }: TradeExecution, leg: ProtectionLeg): Promise<void> => {
  const algoId = String(order.aid);
  const isStop = leg === 'STOP_LOSS';
  const clearedLinks = isStop
    ? { stopLossAlgoId: null, stopLossOrderId: null }
    : { takeProfitAlgoId: null, takeProfitOrderId: null };
  const stillNamesTheTriggeredOrder = isStop
    ? or(eq(tradeExecutions.stopLossAlgoId, algoId), eq(tradeExecutions.stopLossOrderId, algoId))
    : or(eq(tradeExecutions.takeProfitAlgoId, algoId), eq(tradeExecutions.takeProfitOrderId, algoId));

  const [withExitReason] = await db
    .update(tradeExecutions)
    .set({ exitReason: leg, updatedAt: new Date() })
    .where(eq(tradeExecutions.id, executionId))
    .returning();
  const [withoutTheTriggeredOrder] = await db
    .update(tradeExecutions)
    .set({ ...clearedLinks, updatedAt: new Date() })
    .where(and(eq(tradeExecutions.id, executionId), stillNamesTheTriggeredOrder))
    .returning();

  binancePriceStreamService.invalidateExecutionCache(symbol);

  const stored = withoutTheTriggeredOrder ?? withExitReason;
  if (stored) broadcastStoredExecution(stored);
  logger.info(
    { executionId, clearedFields: Object.keys(clearedLinks), exitReason: leg },
    '[FuturesUserStream] Cleared triggered protection order IDs + emitted position update'
  );
};

const settleTriggeredLeg = async (report: AlgoReport, execution: TradeExecution, leg: ProtectionLeg): Promise<void> => {
  const { ctx, walletId, order } = report;
  const { s: symbol, aid: algoId } = order;
  rememberExecutionOfTriggeredAlgo(walletId, String(algoId), execution.id);

  const isSLOrder = leg === 'STOP_LOSS';
  const oppositeAlgoId = isSLOrder ? execution.takeProfitAlgoId : execution.stopLossAlgoId;
  const oppositeOrderId = isSLOrder ? execution.takeProfitOrderId : execution.stopLossOrderId;
  const oppositeIsAlgo = Boolean(oppositeAlgoId);
  const orderToCancel = oppositeIsAlgo ? oppositeAlgoId : oppositeOrderId;

  logger.info(
    { executionId: execution.id, algoId, isSLOrder, isTPOrder: !isSLOrder, exitReason: leg, orderToCancel },
    `[FuturesUserStream] > Algo ${leg} order TRIGGERED`
  );

  const apiClient = ctx.connections.get(walletId)?.apiClient;
  if (orderToCancel && apiClient) await cancelExchangeOrder(apiClient, { symbol, orderId: orderToCancel, isAlgo: oppositeIsAlgo });

  await storeTriggeredLeg(report, execution, leg);

  const { id: executionId, side, openedAt } = execution;
  setTimeout(() => {
    void ctx.verifyAlgoFillProcessed({ walletId, executionId, symbol, side, openedAt: openedAt.getTime(), exitReason: leg });
  }, ALGO_FILL_CHECK_DELAY_MS);
};

const legOfAlgo = (execution: TradeExecution, algoId: string): ProtectionLeg | null => {
  if (execution.stopLossAlgoId === algoId || execution.stopLossOrderId === algoId) return 'STOP_LOSS';
  if (execution.takeProfitAlgoId === algoId || execution.takeProfitOrderId === algoId) return 'TAKE_PROFIT';
  return null;
};

const settleTriggeredAlgo = async (report: AlgoReport): Promise<void> => {
  const { ctx, walletId, order } = report;
  const { s: symbol, aid } = order;
  const algoId = String(aid);

  const pendingEntryId = await readPendingEntryIdOfAlgo(report);
  if (pendingEntryId) {
    await handleTriggeredEntry({ ctx, walletId, symbol, algoId, pendingExecutionId: pendingEntryId });
    return;
  }

  const openExecutions = await db
    .select()
    .from(tradeExecutions)
    .where(futuresExecutionsOfSymbol({ walletId, symbol, status: 'open' }));
  const execution = openExecutions.find((entry) => legOfAlgo(entry, algoId) !== null) ?? openExecutions[0];
  if (!execution) {
    logger.warn({ walletId, symbol, algoId: aid, openCount: openExecutions.length }, '[FuturesUserStream] No open execution found for algo order');
    return;
  }

  const leg = legOfAlgo(execution, algoId);
  if (!leg) {
    logger.trace(
      { walletId, symbol, algoId: aid, stopLossAlgoId: execution.stopLossAlgoId, takeProfitAlgoId: execution.takeProfitAlgoId },
      '[FuturesUserStream] Algo order not recognized as SL or TP for this execution'
    );
    return;
  }

  await settleTriggeredLeg(report, execution, leg);
};

export async function handleAlgoOrderUpdate(
  ctx: UserStreamContext,
  walletId: string,
  { o: order }: FuturesAlgoOrderUpdate
): Promise<void> {
  const { s: symbol, aid: algoId, X: status } = order;
  const report: AlgoReport = { ctx, walletId, order };

  logReceivedReport(walletId, order);
  await waitForEntryMove({ walletId, symbol, orderId: String(algoId), clientOrderId: order.caid });
  if (STATUSES_BEFORE_THE_END.has(status)) {
    await takeReportOfEntryInDoubt({ walletId, orderId: String(algoId), clientOrderId: order.caid, isStillResting: status !== 'TRIGGERED', isConditional: true });
  }

  if (status === 'REJECTED' || status === 'EXPIRED') {
    await settleRefusedAlgo(report, status);
    return;
  }
  if (status === 'CANCELED') await settleCancelledAlgo(report);
  if (status === 'FINISHED') await settleFinishedAlgo(report);
  if (status !== 'TRIGGERED') return;

  try {
    await settleTriggeredAlgo(report);
  } catch (error) {
    logger.error({ walletId, algoId, error: serializeError(error) }, '[FuturesUserStream] Error handling algo order update');
  }
}
