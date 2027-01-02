import type { USDMClient } from 'binance';
import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { calculatePnl } from '@marketmind/utils';
import { logger } from '../../logging/logger';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { executionWhileOpen } from '../executions/futures-executions';
import { getWebSocketService } from '../websocket';
import type { UserStreamContext } from './types';
import { convertStoredEntryFee, feeInQuoteAsset, quoteAssetOfFuturesSymbol } from '../wallets/commission-in-quote-asset';
import { readEventFee, readFilledOrderFee } from './entry-fill-fee';
import { announceCancelledLevelsOfReversal } from '../executions/position-reversed-notice';
import { OPPOSITE_SIDE, quantityOpenedByAFlip, shareExitFill, type ExitFillShare } from './exit-fill-shares';
import { latestReportedSize, type TrackedFill } from './fill-reports';
import { readPositionAfterFill, type PositionAfterFill } from './position-after-fill';
import { filledTheWholeEntry } from './exit-order-memory';
import { bookEntryFeeOfTheFlip, openFlippedPosition } from './flipped-position';
import { sellLeftover } from './leftover-sale';
import { cancelStoredProtectionOrders } from './orders-after-close';
import { announceTradeClosed } from './announce-trade-closed';
import { emitPositionPartialCloseToast } from './emit-position-toast';
import { cancelOrdersLinkedDuringTheClose } from './protection-link-write';
import { NO_PROTECTION_ORDERS } from '../executions/no-protection-orders';

type OpenTrade = TradeExecution;

export interface ExitBookedAs {
  exitSource: 'ALGORITHM' | 'MANUAL';
  exitReason: string | null;
  toastSource: 'EXIT_FILL' | 'UNTRACKED_FILL';
}

const BOOKED_BY_THE_ALGORITHM: ExitBookedAs = { exitSource: 'ALGORITHM', exitReason: null, toastSource: 'EXIT_FILL' };

interface ExitFillContext {
  trackedFill?: TrackedFill;
  fromOwnProtectionOrder: boolean;
  lastFilledQuantity: number;
  commissionAsset: string;
  filledAt: number;
  otherEntriesOnSide: OpenTrade[];
  bookedAs?: ExitBookedAs;
  orderType: string;
  triggeredAlgoId?: string;
}

interface BookedExit {
  walletId: string;
  symbol: string;
  share: ExitFillShare<OpenTrade>;
  exitPrice: number;
}

interface EntryReduction extends Omit<BookedExit, 'exitPrice'> {
  ctx: UserStreamContext;
  entryPriceOnExchange: number | null;
}

interface PartialResult extends BookedExit {
  exitFee: number;
}

interface FullExit extends BookedExit {
  bookedAs: ExitBookedAs;
}

interface ClosedExit extends FullExit {
  closedAt: Date;
}

interface FullResult extends ClosedExit {
  entryFee: number;
  exitFee: number;
}

const resultOfFullExit = ({ share, exitPrice, entryFee, exitFee }: Pick<FullResult, 'share' | 'exitPrice' | 'entryFee' | 'exitFee'>) => {
  const { execution, closedQuantity } = share;
  const { netPnl, pnlPercent } = calculatePnl({
    entryPrice: parseFloat(execution.entryPrice),
    exitPrice,
    quantity: closedQuantity,
    side: execution.side,
    marketType: 'FUTURES',
    leverage: execution.leverage ?? 1,
    accumulatedFunding: parseFloat(execution.accumulatedFunding ?? '0'),
    entryFee,
    exitFee,
  });
  return {
    pnl: sql`coalesce(${tradeExecutions.partialClosePnl}, 0) + ${netPnl.toString()}`,
    pnlPercent: pnlPercent.toString(),
    fees: (entryFee + exitFee).toString(),
    exitFee: exitFee.toString(),
  };
};

const reduceEntry = async ({ ctx, walletId, symbol, share, entryPriceOnExchange }: EntryReduction): Promise<boolean> => {
  const { execution, quantityLeft } = share;
  const [reduced] = await db
    .update(tradeExecutions)
    .set({
      quantity: quantityLeft.toString(),
      exitReason: null,
      ...(entryPriceOnExchange ? { entryPrice: entryPriceOnExchange.toString() } : {}),
      updatedAt: new Date(),
    })
    .where(executionWhileOpen(execution.id))
    .returning({ id: tradeExecutions.id });

  if (!reduced) {
    logger.warn({ executionId: execution.id, symbol }, '[FuturesUserStream] Partial exit not booked - the entry is no longer open');
    return false;
  }

  if (execution.stopLoss ?? execution.takeProfit) ctx.scheduleProtectionResize(execution.id, walletId, symbol);
  binancePriceStreamService.invalidateExecutionCache(symbol);
  return true;
};

const bookPartialResult = async ({ walletId, symbol, share, exitPrice, exitFee }: PartialResult): Promise<void> => {
  const { execution, closedQuantity, quantityLeft } = share;
  const { grossPnl } = calculatePnl({
    entryPrice: parseFloat(execution.entryPrice),
    exitPrice,
    quantity: closedQuantity,
    side: execution.side,
    marketType: 'FUTURES',
  });
  const partialPnl = grossPnl - exitFee;

  const [booked] = await db
    .update(tradeExecutions)
    .set({
      partialClosePnl: sql`coalesce(${tradeExecutions.partialClosePnl}, 0) + ${partialPnl.toString()}`,
      pnl: sql`case when ${tradeExecutions.status} = 'closed' then ${tradeExecutions.pnl} + ${partialPnl.toString()} else ${tradeExecutions.pnl} end`,
      updatedAt: new Date(),
    })
    .where(eq(tradeExecutions.id, execution.id))
    .returning();
  if (!booked) return;

  logger.info(
    { executionId: execution.id, symbol, closedQuantity, quantityLeft, partialPnl: partialPnl.toFixed(4) },
    '[FuturesUserStream] Partial close detected — updated quantity, position remains open'
  );

  const wsService = getWebSocketService();
  if (!wsService) return;
  wsService.emitPositionUpdate(walletId, booked);
  emitPositionPartialCloseToast(wsService, walletId, {
    executionId: execution.id,
    symbol,
    side: execution.side,
    closedQuantity,
    remainingQuantity: quantityLeft,
    exitPrice,
    partialPnl,
  });
};

const closeEntry = async (exit: FullExit): Promise<ClosedExit | null> => {
  const { symbol, share, exitPrice, bookedAs } = exit;
  const closedAt = new Date();
  const { exitSource, exitReason } = bookedAs;
  const { execution, closedQuantity } = share;
  const [closed] = await db
    .update(tradeExecutions)
    .set({
      ...resultOfFullExit({ share, exitPrice, entryFee: 0, exitFee: 0 }),
      status: 'closed',
      quantity: Math.max(closedQuantity, parseFloat(execution.quantity)).toString(),
      exitPrice: exitPrice.toString(),
      closedAt,
      exitSource,
      exitReason,
      ...NO_PROTECTION_ORDERS,
      updatedAt: new Date(),
    })
    .where(executionWhileOpen(execution.id))
    .returning({ id: tradeExecutions.id });

  if (!closed) {
    logger.info(
      { executionId: execution.id, symbol },
      '[FuturesUserStream] Position already closed by another process - skipping'
    );
    return null;
  }

  cancelOrdersLinkedDuringTheClose(execution);
  binancePriceStreamService.invalidateExecutionCache(symbol);
  return { ...exit, closedAt };
};

const STORED_RESULT = { pnl: tradeExecutions.pnl, pnlPercent: tradeExecutions.pnlPercent };

const readStoredResult = async (executionId: string) => {
  const [stored] = await db.select(STORED_RESULT).from(tradeExecutions).where(eq(tradeExecutions.id, executionId)).limit(1);
  return stored;
};

const bookFullResult = async (exit: FullResult): Promise<void> => {
  const { walletId, symbol, share, exitPrice, entryFee, bookedAs, closedAt } = exit;
  const { execution } = share;
  const [booked] = await db
    .update(tradeExecutions)
    .set({
      ...resultOfFullExit(exit),
      entryFee: entryFee.toString(),
      ...(execution.commissionAsset ? { commissionAsset: quoteAssetOfFuturesSymbol(symbol) } : {}),
      updatedAt: new Date(),
    })
    .where(and(
      eq(tradeExecutions.id, execution.id),
      eq(tradeExecutions.status, 'closed'),
      eq(tradeExecutions.closedAt, closedAt),
      eq(tradeExecutions.fees, '0'),
    ))
    .returning(STORED_RESULT);
  if (!booked) logger.info({ executionId: execution.id, symbol }, '[FuturesUserStream] Fees of a closed trade already written by another process - kept');

  const result = booked ?? await readStoredResult(execution.id);
  const pnl = parseFloat(result?.pnl ?? '0');
  const pnlPercent = parseFloat(result?.pnlPercent ?? '0');
  const reasonShown = bookedAs.exitReason ?? 'TAKE_PROFIT';
  announceTradeClosed({ walletId, execution, exitPrice, pnl, pnlPercent, exitReason: reasonShown, source: bookedAs.toastSource });

  logger.info(
    { executionId: execution.id, symbol, exitPrice: exitPrice.toFixed(2), pnl: pnl.toFixed(2), pnlPercent: pnlPercent.toFixed(2), exitReason: reasonShown },
    '[FuturesUserStream] Position closed via order fill'
  );
};

interface ExitReasons {
  bookedAs: ExitBookedAs;
  filledExecutionId: string;
  isLiquidation: boolean;
  isAlgoTriggerFill: boolean;
  isStopOrder: boolean;
}

const exitReasonOf = (entry: OpenTrade, { bookedAs, filledExecutionId, isLiquidation, isAlgoTriggerFill, isStopOrder }: ExitReasons): string | null => {
  if (isLiquidation) return 'LIQUIDATION';
  if (bookedAs.exitReason) return bookedAs.exitReason;
  if (isAlgoTriggerFill && entry.id === filledExecutionId) return entry.exitReason;
  return isStopOrder ? 'STOP_LOSS' : 'TAKE_PROFIT';
};

interface FilledExit {
  ctx: UserStreamContext;
  apiClient: USDMClient | undefined;
  walletId: string;
  execution: OpenTrade;
  symbol: string;
  orderId: number;
  filledQuantity: number;
  position: PositionAfterFill;
  isTheOnlyEntry: boolean;
}

const isLeftoverSold = async (exit: FilledExit, quantityLeft: number, fromOwnProtectionOrder: boolean): Promise<boolean> => {
  const { apiClient, walletId, execution, symbol, orderId, filledQuantity, position, isTheOnlyEntry } = exit;
  const isLeftoverOfTheEntry = fromOwnProtectionOrder
    && isTheOnlyEntry
    && position.isExactlyAtTheFill
    && quantityLeft > 0
    && filledTheWholeEntry({
      walletId,
      orderId,
      executionId: execution.id,
      storedQuantity: parseFloat(execution.quantity),
      filledQuantity,
      sizeLeft: quantityLeft,
    });
  if (!isLeftoverOfTheEntry || !apiClient) return false;
  return sellLeftover({ apiClient, walletId, symbol, side: execution.side, executionId: execution.id, quantity: quantityLeft });
};

const reduceEntries = async (exit: FilledExit, shares: ExitFillShare<OpenTrade>[]): Promise<ExitFillShare<OpenTrade>[]> => {
  const { ctx, walletId, execution, symbol, position, isTheOnlyEntry } = exit;
  const entryPriceOnExchange = isTheOnlyEntry && position.entryPrice > 0 ? position.entryPrice : null;
  const reducedShares: ExitFillShare<OpenTrade>[] = [];
  for (const share of shares.filter(({ quantityLeft }) => quantityLeft > 0)) {
    const sizeReportedSince = isTheOnlyEntry ? latestReportedSize(walletId, symbol, execution.side) : 0;
    const reducedShare = { ...share, quantityLeft: sizeReportedSince > 0 && position.isExactlyAtTheFill ? sizeReportedSince : share.quantityLeft };
    if (await reduceEntry({ ctx, walletId, symbol, share: reducedShare, entryPriceOnExchange })) reducedShares.push(reducedShare);
  }
  return reducedShares;
};

const closeEntries = async (
  { apiClient, walletId, symbol }: FilledExit,
  shares: ExitFillShare<OpenTrade>[],
  { exitPrice, reasons }: { exitPrice: number; reasons: ExitReasons },
): Promise<ClosedExit[]> => {
  const closedExits: ClosedExit[] = [];
  for (const share of shares.filter(({ quantityLeft }) => quantityLeft <= 0)) {
    if (apiClient) void cancelStoredProtectionOrders(apiClient, share.execution);
    const bookedAs = { ...reasons.bookedAs, exitReason: exitReasonOf(share.execution, reasons) };
    const closed = await closeEntry({ walletId, symbol, share, exitPrice, bookedAs });
    if (closed) closedExits.push(closed);
  }
  return closedExits;
};

interface NewSide {
  openedQuantity: number;
  exitPrice: number;
  orderType: string;
  triggeredAlgoId: string | undefined;
}

const openNewSide = async (
  { ctx, walletId, execution, symbol, orderId, position }: FilledExit,
  { openedQuantity, exitPrice, orderType, triggeredAlgoId }: NewSide,
): Promise<string | null> => {
  const side = OPPOSITE_SIDE[execution.side];
  const quantity = position.isExactlyAtTheFill ? latestReportedSize(walletId, symbol, side) : openedQuantity;
  if (quantity === 0) return null;
  return openFlippedPosition({
    ctx,
    closedEntry: execution,
    side,
    quantity,
    entryPrice: position.isExactlyAtTheFill && position.entryPrice > 0 ? position.entryPrice : exitPrice,
    orderId: String(orderId),
    orderType,
    triggeredAlgoId,
  });
};

export interface ExitFill extends ExitFillContext {
  ctx: UserStreamContext;
  walletId: string;
  execution: OpenTrade;
  symbol: string;
  orderId: number;
  avgPrice: string;
  lastFilledPrice: string;
  executedQty: string;
  commission: string;
  isStopOrder: boolean;
  isAlgoTriggerFill: boolean;
  isLiquidation: boolean;
}

export async function handleExitFill({
  ctx,
  walletId,
  execution,
  symbol,
  orderId,
  avgPrice,
  lastFilledPrice,
  executedQty,
  commission,
  isStopOrder,
  isAlgoTriggerFill,
  isLiquidation,
  trackedFill,
  fromOwnProtectionOrder,
  lastFilledQuantity,
  commissionAsset,
  filledAt,
  otherEntriesOnSide,
  bookedAs = BOOKED_BY_THE_ALGORITHM,
  orderType,
  triggeredAlgoId,
}: ExitFill): Promise<void> {
  if (isAlgoTriggerFill) {
    logger.info(
      { executionId: execution.id, orderId, exitReason: execution.exitReason },
      '[FuturesUserStream] Processing fill from algo order trigger'
    );
  }

  const wallet = await ctx.getCachedWallet(walletId);
  if (!wallet) throw new Error(`Wallet not found: ${walletId}`);

  const apiClient = ctx.connections.get(walletId)?.apiClient;

  const exitPrice = parseFloat(avgPrice || lastFilledPrice);
  const filledQuantity = parseFloat(executedQty);

  const closesTheWholeEntry = fromOwnProtectionOrder && filledQuantity >= parseFloat(execution.quantity);
  const exitFill = { execution, otherEntriesOnSide, filledQuantity, closesTheWholeEntry };
  const position = await readPositionAfterFill({ ...exitFill, apiClient, walletId, symbol, trackedFill });
  if (!position) {
    logger.error(
      { walletId, symbol, orderId, executionId: execution.id },
      '[FuturesUserStream] Size left on the exchange unknown after an exit fill - entry left open with its protection for the position sync'
    );
    return;
  }

  const [ownShare, ...sharesOfOtherEntries] = shareExitFill({ ...exitFill, closesTheWholeEntry: false, position });
  if (!ownShare) return;

  const exit: FilledExit = { ctx, apiClient, walletId, execution, symbol, orderId, filledQuantity, position, isTheOnlyEntry: otherEntriesOnSide.length === 0 };
  const isSold = await isLeftoverSold(exit, ownShare.quantityLeft, fromOwnProtectionOrder);
  const shares = [isSold ? { ...ownShare, quantityLeft: 0 } : ownShare, ...sharesOfOtherEntries];
  const quantityShared = shares.reduce((sum, share) => sum + share.closedQuantity, 0);
  const reducedShares = await reduceEntries(exit, shares);

  const exitReasons: ExitReasons = { bookedAs, filledExecutionId: execution.id, isLiquidation, isAlgoTriggerFill, isStopOrder };
  const closedExits = await closeEntries(exit, shares, { exitPrice, reasons: exitReasons });

  if (closedExits.length > 0) {
    const cancelPendingEntries = () => ctx.cancelPendingEntryOrders(walletId, symbol, execution.id);
    void Promise.all([cancelPendingEntries(), ctx.closeResidualPosition(walletId, symbol, execution.id)]).then(cancelPendingEntries);
  }

  const openedQuantity = quantityOpenedByAFlip({ execution, filledQuantity, position }, quantityShared);
  if (openedQuantity > 0) {
    const closedEntries = closedExits.map(({ share }) => share.execution);
    announceCancelledLevelsOfReversal({ walletId, symbol, newSide: OPPOSITE_SIDE[execution.side], closedEntries });
  }

  const feeLookup = { ctx, walletId, symbol, orderId, eventCommission: commission, eventCommissionAsset: commissionAsset, filledAt };
  const readFeePerUnit = async (): Promise<number> => {
    const filledInParts = lastFilledQuantity < filledQuantity;
    const orderFee = feeInQuoteAsset(symbol, filledInParts ? await readFilledOrderFee(feeLookup) : await readEventFee(feeLookup));
    const quantityPaid = quantityShared + openedQuantity;
    return quantityPaid > 0 ? orderFee / quantityPaid : 0;
  };

  const [openedExecutionId, feePerUnit] = await Promise.all([
    openedQuantity > 0 ? openNewSide(exit, { openedQuantity, exitPrice, orderType, triggeredAlgoId }) : null,
    readFeePerUnit(),
  ]);
  if (openedExecutionId) await bookEntryFeeOfTheFlip(openedExecutionId, symbol, feePerUnit * openedQuantity);

  for (const share of reducedShares) await bookPartialResult({ walletId, symbol, share, exitPrice, exitFee: feePerUnit * share.closedQuantity });

  for (const closedExit of closedExits) {
    const entryFee = await convertStoredEntryFee(apiClient, closedExit.share.execution);
    await bookFullResult({ ...closedExit, entryFee, exitFee: feePerUnit * closedExit.share.closedQuantity });
  }
}
