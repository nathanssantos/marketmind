import { logHandlerAction, logHandlerError } from '../binance/binance-event-logger';
import { logger, serializeError } from '../../logging/logger';
import { automaticEntryOfOrderStored } from '../trading/automatic-entry-claims';
import { takeReportOfEntryInDoubt } from '../trading/entry-in-doubt';
import type { UserStreamContext, FuturesOrderUpdate } from './types';
import { followCancelledProtection } from './cancelled-protection';
import { waitForEntryMove } from './entry-move';
import { handleEndedEntryOrder } from './handle-ended-entry-order';
import { handleEntryPart } from './handle-entry-part';
import { findPendingEntryOfOrder, settleFilledOrder, type OrderReport } from './handle-filled-order';
import { trackFill } from './fill-reports';
import { rememberOrderFill } from './exit-order-memory';
import { scheduleIncomeSyncAfterFill } from './income-after-fill';
import { ownsLeftoverSaleReport } from './leftover-sale';

type EndedEntryStatus = 'CANCELED' | 'EXPIRED' | 'REJECTED';

const ENDED_WITHOUT_FILLING: ReadonlySet<string> = new Set<EndedEntryStatus>(['CANCELED', 'EXPIRED', 'REJECTED']);

const isEndedWithoutFilling = (status: string): status is EndedEntryStatus => ENDED_WITHOUT_FILLING.has(status);

const logReceivedReport = (walletId: string, { o: order }: FuturesOrderUpdate): void => {
  const { s: symbol, i: orderId, X: status, x: execType, ps: positionSide } = order;
  logHandlerAction({
    handler: 'order-update',
    walletId,
    orderId,
    action: 'received',
    extra: {
      symbol,
      orderSide: order.S,
      status,
      execType,
      orderType: order.o,
      lastFilledPrice: order.L,
      executedQty: order.z,
      avgPrice: order.ap,
      realizedProfit: order.rp,
      commission: order.n,
      positionSide,
    },
  });
  logger.info({ walletId, symbol, orderId, status, execType, positionSide }, '[FuturesUserStream] Order update received');
};

const settleEndedOrder = async ({ ctx, walletId, event: { o: order } }: OrderReport, status: EndedEntryStatus): Promise<void> => {
  const orderId = String(order.i);
  await handleEndedEntryOrder({
    ctx,
    walletId,
    symbol: order.s,
    orderId,
    status,
    orderQuantity: parseFloat(order.q),
    executedQuantity: parseFloat(order.z),
    averagePrice: parseFloat(order.ap),
    commission: '0',
    commissionAsset: '',
  });
  if (status === 'CANCELED') await followCancelledProtection({ ctx, walletId, symbol: order.s, orderId });
};

const settlePartOfOrder = async ({ ctx, walletId, event: { o: order }, trackedFill }: OrderReport): Promise<void> => {
  const orderId = String(order.i);
  const pendingEntry = await findPendingEntryOfOrder({ walletId, symbol: order.s, orderId });
  if (!pendingEntry) return;

  await handleEntryPart({
    ctx,
    walletId,
    pendingExecutionId: pendingEntry.id,
    symbol: order.s,
    orderId,
    orderQuantity: parseFloat(order.q),
    executedQuantity: parseFloat(order.z),
    averagePrice: parseFloat(order.ap || order.L),
    lastFilledPrice: parseFloat(order.L || order.ap),
    commission: order.n,
    commissionAsset: order.N,
    filledAt: order.T,
    trackedFill,
  });
};

const settleReport = async (report: OrderReport): Promise<'COMPLETED' | 'NOTHING_ELSE_TO_LOG'> => {
  const { X: status, x: execType } = report.event.o;
  if (isEndedWithoutFilling(status)) {
    await settleEndedOrder(report, status);
    return 'NOTHING_ELSE_TO_LOG';
  }
  if (execType === 'TRADE' && status === 'PARTIALLY_FILLED') {
    await settlePartOfOrder(report);
    return 'NOTHING_ELSE_TO_LOG';
  }
  if (execType !== 'TRADE' || status !== 'FILLED') return 'COMPLETED';
  return await settleFilledOrder(report) === 'EXIT_BOOKED' ? 'COMPLETED' : 'NOTHING_ELSE_TO_LOG';
};

export async function handleOrderUpdate(
  ctx: UserStreamContext,
  walletId: string,
  event: FuturesOrderUpdate
): Promise<void> {
  const handlerStartedAt = Date.now();
  const { o: order } = event;
  const trackedFill = order.x === 'TRADE' ? trackFill(walletId, event) : undefined;
  if (trackedFill) rememberOrderFill(walletId, event);
  if (order.x === 'TRADE') scheduleIncomeSyncAfterFill(ctx, walletId);
  if (ownsLeftoverSaleReport(event)) return;

  try {
    logReceivedReport(walletId, event);

    const orderId = String(order.i);
    await automaticEntryOfOrderStored({ walletId, symbol: order.s, orderId, side: order.S });
    await waitForEntryMove({ walletId, symbol: order.s, orderId, clientOrderId: order.c });
    await takeReportOfEntryInDoubt({ walletId, orderId, clientOrderId: order.c, isStillResting: order.X === 'NEW' });

    if (await settleReport({ ctx, walletId, event, trackedFill }) === 'NOTHING_ELSE_TO_LOG') return;
    logHandlerAction({
      handler: 'order-update',
      walletId,
      orderId: order.i,
      action: 'completed',
      latencyMs: Date.now() - handlerStartedAt,
    });
  } catch (error) {
    logger.error({ walletId, error: serializeError(error) }, '[FuturesUserStream] Error handling order update');
    logHandlerError('order-update', walletId, error, { orderId: order.i, latencyMs: Date.now() - handlerStartedAt });
  }
}
