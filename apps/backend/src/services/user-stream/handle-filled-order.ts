import { TIME_MS } from '@marketmind/types';
import { and, asc, eq } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { logger } from '../../logging/logger';
import { isPositive } from '../../utils/is-positive';
import { detectExitReason, isClosingSide } from '../executions/execution-manager';
import { executionWhileOpen, futuresExecutionsOfSymbol } from '../executions/futures-executions';
import { broadcastStoredExecution } from '../executions/stored-execution-broadcast';
import { isEntryClosedAfterRefusedStop } from '../trading/automatic-entry-record';
import { addFeeOfFilledOrder, nothingCounted, readFilledOrderFee, type FilledOrderFeeLookup } from './entry-fill-fee';
import { executionOfTriggeredAlgo } from './exit-order-memory';
import type { TrackedFill } from './fill-reports';
import { handleExitFill } from './handle-exit-fill';
import { handleIntendedEntryFill } from './handle-intended-entry';
import { handlePendingFill, type PendingFillOutcome } from './handle-pending-fill';
import { handleManualOrderFill, handleUntrackedReduceFill } from './handle-untracked-fill';
import type { FuturesOrderUpdate, UserStreamContext } from './types';

const ALGO_ORDER_FILL = 'ALGO_CONDITION';
const LIQUIDATION_ORDER = 'LIQUIDATION';
const OLDEST_OPEN_ENTRY_ATTRIBUTION = 'oldest-open-entry';
const ENTRY_PRICE_DRIFT_RATIO = 0.0001;
const RECENT_ALGO_ENTRY_MS = 10 * TIME_MS.SECOND;

export interface OrderReport {
  ctx: UserStreamContext;
  walletId: string;
  event: FuturesOrderUpdate;
  trackedFill: TrackedFill | undefined;
}

interface FillAttribution {
  execution: TradeExecution | undefined;
  isGuess: boolean;
  filledOwnProtectionOrder: boolean;
  isReportedOrder: (storedOrderId: string | null) => boolean;
}

interface AttributedFill extends OrderReport {
  execution: TradeExecution;
}

interface FilledLeg {
  isStop: boolean;
  isAlgoTrigger: boolean;
}

export const findPendingEntryOfOrder = async (
  { walletId, symbol, orderId }: { walletId: string; symbol: string; orderId: string }
): Promise<TradeExecution | undefined> => {
  const [pendingEntry] = await db
    .select()
    .from(tradeExecutions)
    .where(and(futuresExecutionsOfSymbol({ walletId, symbol, status: 'pending' }), eq(tradeExecutions.entryOrderId, orderId)))
    .limit(1);
  return pendingEntry;
};

const readOpenEntriesOldestFirst = (walletId: string, symbol: string): Promise<TradeExecution[]> =>
  db
    .select()
    .from(tradeExecutions)
    .where(futuresExecutionsOfSymbol({ walletId, symbol, status: 'open' }))
    .orderBy(asc(tradeExecutions.openedAt), asc(tradeExecutions.createdAt), asc(tradeExecutions.id));

const averagePriceOf = ({ o: { ap: averagePrice, L: lastFilledPrice } }: FuturesOrderUpdate): number =>
  parseFloat(averagePrice || lastFilledPrice);

const feeLookupOf = ({ ctx, walletId, event: { o: order } }: OrderReport): FilledOrderFeeLookup => ({
  ctx,
  walletId,
  symbol: order.s,
  orderId: order.i,
  eventCommission: order.n,
  eventCommissionAsset: order.N,
  filledAt: order.T,
});

const attributeFill = ({ walletId, event: { o: order } }: OrderReport, openEntries: TradeExecution[]): FillAttribution => {
  const orderId = String(order.i);
  const algoId = order.si === undefined ? undefined : String(order.si);
  const isReportedOrder = (storedOrderId: string | null): boolean =>
    !!storedOrderId && (storedOrderId === orderId || storedOrderId === algoId);
  const triggeredExecutionId = algoId === undefined ? undefined : executionOfTriggeredAlgo(walletId, algoId);

  const ownerOfProtectionOrder = openEntries.find((entry) =>
    isReportedOrder(entry.stopLossOrderId) ||
    isReportedOrder(entry.stopLossAlgoId) ||
    isReportedOrder(entry.takeProfitOrderId) ||
    isReportedOrder(entry.takeProfitAlgoId) ||
    entry.id === triggeredExecutionId
  );
  const ownerOfEntryOrder = openEntries.find((entry) => entry.entryOrderId === orderId);
  const waitingForAlgoFill = order.st === ALGO_ORDER_FILL && !ownerOfProtectionOrder && !ownerOfEntryOrder
    ? openEntries.find((entry) => entry.exitReason === 'STOP_LOSS' || entry.exitReason === 'TAKE_PROFIT')
    : undefined;
  const owner = ownerOfProtectionOrder ?? ownerOfEntryOrder ?? waitingForAlgoFill;

  return {
    execution: owner ?? openEntries[0],
    isGuess: !owner,
    filledOwnProtectionOrder: !!ownerOfProtectionOrder,
    isReportedOrder,
  };
};

const settleFillWithoutOpenEntry = async ({ ctx, walletId, event, trackedFill }: OrderReport): Promise<void> => {
  const { o: order } = event;
  const isReduceFill = await handleUntrackedReduceFill(ctx, walletId, {
    symbol: order.s,
    orderSide: order.S,
    orderId: order.i,
    avgPrice: order.ap,
    lastFilledPrice: order.L,
    executedQty: order.z,
    realizedProfit: order.rp,
    commission: order.n,
    commissionAsset: order.N,
    isLiquidation: order.o === LIQUIDATION_ORDER,
    trackedFill,
    lastFilledQuantity: parseFloat(order.l),
    filledAt: order.T,
    orderType: order.o,
  });
  if (isReduceFill) return;

  if (await isEntryClosedAfterRefusedStop({ walletId, orderId: String(order.i), executedQuantity: parseFloat(order.z) })) return;

  if (await handleIntendedEntryFill({ ctx, walletId, symbol: order.s, clientOrderId: order.c })) return;

  await handleManualOrderFill({
    ctx,
    walletId,
    symbol: order.s,
    orderSide: order.S,
    orderId: order.i,
    avgPrice: order.ap,
    lastFilledPrice: order.L,
    executedQty: order.z,
    openExecutionCount: 0,
  });
};

const legNamedByTheOrder = (
  { event: { o: order }, execution }: AttributedFill,
  isReportedOrder: FillAttribution['isReportedOrder']
): FilledLeg | null => {
  const isStop = isReportedOrder(execution.stopLossOrderId) || isReportedOrder(execution.stopLossAlgoId);
  const isTarget = isReportedOrder(execution.takeProfitOrderId) || isReportedOrder(execution.takeProfitAlgoId);
  const isAlgoTrigger = order.st === ALGO_ORDER_FILL && !isStop && !isTarget && !!execution.exitReason;
  return isStop || isTarget || isAlgoTrigger ? { isStop, isAlgoTrigger } : null;
};

const legDetectedByRealizedProfit = ({ event, execution }: AttributedFill): FilledLeg | null => {
  const { o: order } = event;
  const realizedProfit = parseFloat(order.rp || '0');
  if (realizedProfit === 0 || !isClosingSide(execution.side, order.S)) return null;

  const exitPrice = averagePriceOf(event);
  const entryPrice = parseFloat(execution.entryPrice);
  const detectedExitReason = detectExitReason(execution.side, entryPrice, exitPrice);

  logger.warn(
    { executionId: execution.id, symbol: order.s, orderId: order.i, realizedProfit, exitPrice, entryPrice, detectedExitReason },
    '[FuturesUserStream] ! Detected closing order via realizedProfit fallback - ALGO_UPDATE may have been missed'
  );
  return { isStop: detectedExitReason === 'STOP_LOSS', isAlgoTrigger: false };
};

const correctPriceOfTrackedEntry = async (fill: AttributedFill): Promise<void> => {
  const { execution, event: { o: order } } = fill;
  const filledPrice = parseFloat(order.ap || order.L || '0');
  const storedPrice = parseFloat(execution.entryPrice);
  const priceDelta = Math.abs(filledPrice - storedPrice);
  const needsCorrection = filledPrice > 0 && (storedPrice <= 0 || priceDelta / storedPrice > ENTRY_PRICE_DRIFT_RATIO);
  if (!needsCorrection) {
    logger.info({ executionId: execution.id, orderId: order.i }, '[FuturesUserStream] Entry fill for already-tracked manual execution - within tolerance, skipping');
    return;
  }

  const [withEntryPrice] = await db
    .update(tradeExecutions)
    .set({ entryPrice: filledPrice.toString(), updatedAt: new Date() })
    .where(eq(tradeExecutions.id, execution.id))
    .returning();
  if (withEntryPrice) broadcastStoredExecution(withEntryPrice);
  logger.info(
    { executionId: execution.id, orderId: order.i, oldEntry: storedPrice, newEntry: filledPrice, deltaPct: ((priceDelta / storedPrice) * 100).toFixed(3) },
    '[FuturesUserStream] Corrected entry price for tracked exec from WS avgPrice',
  );

  const { amount: entryFee, asset } = await readFilledOrderFee(feeLookupOf(fill));
  if (!isPositive(entryFee)) return;
  const [withEntryFee] = await db
    .update(tradeExecutions)
    .set({ entryFee: entryFee.toString(), commissionAsset: asset, updatedAt: new Date() })
    .where(executionWhileOpen(execution.id))
    .returning();
  if (withEntryFee) broadcastStoredExecution(withEntryFee);
};

const addFillToOpenEntry = async (fill: AttributedFill): Promise<void> => {
  const { ctx, walletId, event, execution, trackedFill } = fill;
  const { o: order } = event;
  const recentAlgoEntryKey = `${walletId}:${order.s}`;
  const recentAlgoEntryAt = ctx.recentAlgoEntrySymbols.get(recentAlgoEntryKey);
  if (recentAlgoEntryAt && Date.now() - recentAlgoEntryAt < RECENT_ALGO_ENTRY_MS) {
    ctx.recentAlgoEntrySymbols.delete(recentAlgoEntryKey);
    await ctx.withPyramidLock(walletId, order.s, async () => {
      await ctx.syncPositionFromExchange(walletId, order.s, execution.id, 'Synced position from exchange (algo entry fill followup)', { protectionResize: 'ON_QUANTITY_CHANGE' });
    });
    return;
  }

  await ctx.withPyramidLock(walletId, order.s, async () => {
    await ctx.mergeIntoExistingPosition({
      walletId,
      symbol: order.s,
      executionId: execution.id,
      addedQuantity: parseFloat(order.z || '0'),
      addedPrice: averagePriceOf(event),
      logContext: 'Pyramided into existing position',
      trackedFill,
    });
  });
  await addFeeOfFilledOrder(feeLookupOf(fill), execution.id, nothingCounted(order.s));
};

const settleFillThatClosesNothing = async (fill: AttributedFill): Promise<void> => {
  const { walletId, event: { o: order }, execution } = fill;
  const isEntryFill = !isClosingSide(execution.side, order.S) && parseFloat(order.rp || '0') === 0;
  if (!isEntryFill) {
    logger.warn(
      { walletId, symbol: order.s, orderId: order.i, executionId: execution.id },
      '[FuturesUserStream] Order not recognized as SL or TP'
    );
    return;
  }

  if (execution.entryOrderId === String(order.i)) await correctPriceOfTrackedEntry(fill);
  else await addFillToOpenEntry(fill);
};

const openPendingEntry = ({ ctx, walletId, event, trackedFill }: OrderReport, pendingExecutionId: string): Promise<PendingFillOutcome> => {
  const { o: order } = event;
  const executedQuantity = parseFloat(order.z);
  return handlePendingFill({
    ctx,
    walletId,
    pendingExecutionId,
    symbol: order.s,
    orderId: String(order.i),
    fillPrice: averagePriceOf(event),
    executedQuantity,
    quantityToMerge: executedQuantity,
    quantityToProtect: executedQuantity,
    commission: order.n,
    commissionAsset: order.N,
    filledAt: order.T,
    trackedFill,
  });
};

export const settleFilledOrder = async (report: OrderReport): Promise<'EXIT_BOOKED' | 'NOT_AN_EXIT'> => {
  const { ctx, walletId, event: { o: order }, trackedFill } = report;
  const pendingEntry = await findPendingEntryOfOrder({ walletId, symbol: order.s, orderId: String(order.i) });
  if (pendingEntry && await openPendingEntry(report, pendingEntry.id) === 'SETTLED') return 'NOT_AN_EXIT';

  const openEntries = await readOpenEntriesOldestFirst(walletId, order.s);
  const { execution, isGuess, filledOwnProtectionOrder, isReportedOrder } = attributeFill(report, openEntries);
  if (!execution) {
    await settleFillWithoutOpenEntry(report);
    return 'NOT_AN_EXIT';
  }

  if (isGuess && openEntries.length > 1) {
    logger.warn(
      { walletId, symbol: order.s, orderId: order.i, executionId: execution.id, openEntries: openEntries.length, attribution: OLDEST_OPEN_ENTRY_ATTRIBUTION },
      '[FuturesUserStream] Fill matched no stored order id - attributed to the oldest open entry of the symbol'
    );
  }

  const fill: AttributedFill = { ...report, execution };
  const leg = legNamedByTheOrder(fill, isReportedOrder) ?? legDetectedByRealizedProfit(fill);
  if (!leg) {
    await settleFillThatClosesNothing(fill);
    return 'NOT_AN_EXIT';
  }

  await handleExitFill({
    ctx,
    walletId,
    execution,
    symbol: order.s,
    orderId: order.i,
    avgPrice: order.ap,
    lastFilledPrice: order.L,
    executedQty: order.z,
    commission: order.n,
    isStopOrder: leg.isStop,
    isAlgoTriggerFill: leg.isAlgoTrigger,
    isLiquidation: order.o === LIQUIDATION_ORDER,
    trackedFill,
    fromOwnProtectionOrder: filledOwnProtectionOrder,
    lastFilledQuantity: parseFloat(order.l),
    commissionAsset: order.N,
    filledAt: order.T,
    otherEntriesOnSide: openEntries.filter((entry) => entry.id !== execution.id && entry.side === execution.side),
    orderType: order.o,
    ...(order.si === undefined ? {} : { triggeredAlgoId: String(order.si) }),
  });
  return 'EXIT_BOOKED';
};
