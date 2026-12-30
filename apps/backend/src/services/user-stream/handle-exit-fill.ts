import { and, eq, sql } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions } from '../../db/schema';
import { calculatePnl } from '@marketmind/utils';
import { logHandlerAction, logHandlerError } from '../binance-event-logger';
import { logger, serializeError } from '../logger';
import { binancePriceStreamService } from '../binance-price-stream';
import { emitPositionClosedEvents } from '../wallet-broadcast';
import { getWebSocketService } from '../websocket';
import { getPositionEventBus } from '../scalping/position-event-bus';
import type { UserStreamContext } from './types';
import { convertStoredEntryFee, feeInQuoteAsset, quoteAssetOfFuturesSymbol } from '../commission-in-quote-asset';
import { readEventFee, readFilledOrderFee } from './entry-fill-fee';
import { shareExitFill, type ExitFillShare } from './exit-fill-shares';
import { latestReportedSize, type TrackedFill } from './fill-reports';
import { readPositionAfterFill } from './position-after-fill';
import { filledTheWholeEntry } from './exit-order-memory';
import { sellLeftover } from './leftover-sale';
import { cancelStoredProtectionOrders } from './orders-after-close';
import { emitPositionClosedToast, emitPositionPartialCloseToast } from './emit-position-toast';
import { cancelOrdersLinkedDuringTheClose } from './protection-link-write';

type OpenTrade = typeof tradeExecutions.$inferSelect;

export interface ExitBookedAs {
  exitSource: 'ALGORITHM' | 'MANUAL';
  exitReason: string | null;
  toastSource: 'EXIT_FILL' | 'UNTRACKED_FILL';
}

export interface ExitFillContext {
  trackedFill?: TrackedFill;
  fromOwnProtectionOrder: boolean;
  lastFilledQuantity: number;
  commissionAsset: string;
  filledAt: number;
  otherEntriesOnSide: OpenTrade[];
  bookedAs?: ExitBookedAs;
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
    .where(and(eq(tradeExecutions.id, execution.id), eq(tradeExecutions.status, 'open')))
    .returning({ id: tradeExecutions.id });

  if (!reduced) {
    logger.warn({ executionId: execution.id, symbol }, '[FuturesUserStream] Partial exit not booked - the entry is no longer open');
    return false;
  }

  if (execution.stopLoss ?? execution.takeProfit) ctx.scheduleDebouncedSlTpUpdate(execution.id, walletId, symbol);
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
      stopLossAlgoId: null,
      stopLossOrderId: null,
      takeProfitAlgoId: null,
      takeProfitOrderId: null,
      updatedAt: new Date(),
    })
    .where(and(eq(tradeExecutions.id, execution.id), eq(tradeExecutions.status, 'open')))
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
  emitPositionClosedEvents({ walletId, execution, symbol, exitPrice, pnl, pnlPercent, exitReason: reasonShown });

  const wsService = getWebSocketService();
  if (wsService) {
    emitPositionClosedToast(wsService, walletId, {
      executionId: execution.id,
      symbol,
      side: execution.side,
      exitPrice,
      pnl,
      pnlPercent,
      exitReason: reasonShown,
      source: bookedAs.toastSource,
    });
  }

  getPositionEventBus().emitPositionClosed({ walletId, symbol, side: execution.side, pnl, executionId: execution.id });

  logger.info(
    { executionId: execution.id, symbol, exitPrice: exitPrice.toFixed(2), pnl: pnl.toFixed(2), pnlPercent: pnlPercent.toFixed(2), exitReason: reasonShown },
    '[FuturesUserStream] Position closed via order fill'
  );
};

export async function handleExitFill(
  ctx: UserStreamContext,
  walletId: string,
  execution: typeof tradeExecutions.$inferSelect,
  symbol: string,
  orderId: number,
  avgPrice: string,
  lastFilledPrice: string,
  executedQty: string,
  commission: string,
  isSLOrder: boolean,
  _isTPOrder: boolean,
  isAlgoTriggerFill: boolean,
  isLiquidation: boolean,
  fill: ExitFillContext,
): Promise<void> {
  if (isAlgoTriggerFill) {
    logger.info(
      {
        executionId: execution.id,
        orderId,
        exitReason: execution.exitReason,
      },
      '[FuturesUserStream] Processing fill from algo order trigger'
    );
  }

  const wallet = await ctx.getCachedWallet(walletId);

  if (!wallet) {
    throw new Error(`Wallet not found: ${walletId}`);
  }

  const apiClient = ctx.connections.get(walletId)?.apiClient;
  const { trackedFill, fromOwnProtectionOrder, lastFilledQuantity, commissionAsset, filledAt, otherEntriesOnSide } = fill;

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

  const isLeftoverOfTheEntry = fromOwnProtectionOrder
    && otherEntriesOnSide.length === 0
    && position.isExactlyAtTheFill
    && ownShare.quantityLeft > 0
    && filledTheWholeEntry({
      walletId,
      orderId,
      executionId: execution.id,
      storedQuantity: parseFloat(execution.quantity),
      filledQuantity,
      sizeLeft: ownShare.quantityLeft,
    });
  const isLeftoverSold = isLeftoverOfTheEntry
    && !!apiClient
    && await sellLeftover({ apiClient, walletId, symbol, side: execution.side, executionId: execution.id, quantity: ownShare.quantityLeft });
  const shares = [isLeftoverSold ? { ...ownShare, quantityLeft: 0 } : ownShare, ...sharesOfOtherEntries];
  const quantityShared = shares.reduce((sum, share) => sum + share.closedQuantity, 0);

  const filledInParts = lastFilledQuantity < filledQuantity;
  const feeLookup = { ctx, walletId, symbol, orderId, eventCommission: commission, eventCommissionAsset: commissionAsset, filledAt };
  const isTheOnlyEntry = otherEntriesOnSide.length === 0;
  const entryPriceOnExchange = isTheOnlyEntry && position.entryPrice > 0 ? position.entryPrice : null;
  const reducedShares: Array<ExitFillShare<OpenTrade>> = [];
  for (const share of shares.filter(({ quantityLeft }) => quantityLeft > 0)) {
    const sizeReportedSince = isTheOnlyEntry ? latestReportedSize(walletId, symbol, execution.side) : 0;
    const reducedShare = { ...share, quantityLeft: sizeReportedSince > 0 && position.isExactlyAtTheFill ? sizeReportedSince : share.quantityLeft };
    if (await reduceEntry({ ctx, walletId, symbol, share: reducedShare, entryPriceOnExchange })) reducedShares.push(reducedShare);
  }

  const bookedAs = fill.bookedAs ?? { exitSource: 'ALGORITHM', exitReason: null, toastSource: 'EXIT_FILL' };
  const exitReasonOf = (entry: OpenTrade): string | null => {
    if (isLiquidation) return 'LIQUIDATION';
    if (bookedAs.exitReason) return bookedAs.exitReason;
    if (isAlgoTriggerFill && entry.id === execution.id) return entry.exitReason;
    return isSLOrder ? 'STOP_LOSS' : 'TAKE_PROFIT';
  };

  const closedExits: ClosedExit[] = [];
  for (const share of shares.filter(({ quantityLeft }) => quantityLeft <= 0)) {
    if (apiClient) void cancelStoredProtectionOrders(apiClient, share.execution);
    const closed = await closeEntry({ walletId, symbol, share, exitPrice, bookedAs: { ...bookedAs, exitReason: exitReasonOf(share.execution) } });
    if (closed) closedExits.push(closed);
  }

  if (closedExits.length > 0) {
    const cancelPendingEntries = () => ctx.cancelPendingEntryOrders(walletId, symbol, execution.id);
    void Promise.all([cancelPendingEntries(), ctx.closeResidualPosition(walletId, symbol, execution.id)]).then(cancelPendingEntries);
  }

  const orderFee = feeInQuoteAsset(symbol, filledInParts ? await readFilledOrderFee(feeLookup) : await readEventFee(feeLookup));
  const feeOf = (share: ExitFillShare<OpenTrade>): number => (quantityShared > 0 ? (orderFee * share.closedQuantity) / quantityShared : 0);

  for (const share of reducedShares) await bookPartialResult({ walletId, symbol, share, exitPrice, exitFee: feeOf(share) });

  for (const exit of closedExits) {
    const entryFee = await convertStoredEntryFee(apiClient, exit.share.execution);
    await bookFullResult({ ...exit, entryFee, exitFee: feeOf(exit.share) });
  }

  if (closedExits.length === 0) return;

  // Run `syncWalletIncome` once in the background to pull REALIZED_PNL +
  // COMMISSION (the WS fill carries them on `rp` / `n`, but we let the
  // REST sync write the canonical row with the real Binance tranId) plus
  // FUNDING_FEE / corrections / etc. that don't ride the trade fill.
  void (async () => {
    const startedAt = Date.now();
    try {
      const { syncWalletIncome } = await import('../income-events/syncFromBinance');
      const wallet2 = await ctx.getCachedWallet(walletId);
      if (!wallet2) return;
      const result = await syncWalletIncome(wallet2);
      logger.info(
        { walletId, executionId: execution.id, inserted: result.inserted, linked: result.linked },
        '[FuturesUserStream] Post-close income event sync (funding / corrections)',
      );
      logHandlerAction({
        handler: 'exit-fill',
        walletId,
        executionId: execution.id,
        action: 'income-sync-funding',
        latencyMs: Date.now() - startedAt,
        extra: { inserted: result.inserted, linked: result.linked },
      });
    } catch (err) {
      logger.warn(
        { walletId, executionId: execution.id, error: serializeError(err) },
        '[FuturesUserStream] Post-close income sync (funding) failed — backfilled by periodic sync',
      );
      logHandlerError('exit-fill', walletId, err, { executionId: execution.id });
    }
  })();

}
