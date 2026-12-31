import type { PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { TIME_MS } from '@marketmind/types';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, type TradeExecution } from '../../db/schema';
import { calculatePnl } from '@marketmind/utils';
import { convertStoredEntryFee, feeInQuoteAsset, quoteAssetOfFuturesSymbol } from '../wallets/commission-in-quote-asset';
import { getOrderEntryFee, getLastClosingTrade, getPosition } from '../binance/binance-futures-client';
import { readSizeLeftOfEntry } from '../position-sync/entry-on-the-exchange';
import { logger, serializeError } from '../../logging/logger';
import { positionSyncService } from '../position-sync/position-sync';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { getWebSocketService } from '../websocket';
import type { UserStreamContext } from './types';
import { executionWhileOpen, futuresExecutionsOfSymbol } from '../executions/futures-executions';
import { emitPositionClosedEvents } from '../wallets/wallet-broadcast';
import { syncAndBroadcastLiveWalletSnapshot } from '../wallets/wallet-snapshot';
import { emitPositionClosedToast } from './emit-position-toast';
import { readOpenOrdersByOrigin } from './app-placed-orders';
import { cancelExchangeOrder, storedProtectionOrdersOf } from './cancel-exchange-orders';
import { cancelStoredProtectionOrders } from './orders-after-close';
import { closeOrphanedSiblings } from './orphaned-siblings';
import { cancelOrdersLinkedDuringTheClose } from './protection-link-write';

const FILL_NOT_FOUND_RETRY_MS = 10 * TIME_MS.SECOND;
const SECOND_CLEANUP_DELAY_MS = 3 * TIME_MS.SECOND;

const readIfStillHeld = async (apiClient: USDMClient, execution: TradeExecution): Promise<boolean | null> => {
  try {
    return await readSizeLeftOfEntry(apiClient, execution) > 0;
  } catch (error) {
    const { id: executionId, walletId, symbol } = execution;
    logger.warn({ walletId, executionId, symbol, error: serializeError(error) }, '[FuturesUserStream] Position not read after an algo trigger - scheduling retry');
    return null;
  }
};

const readEntryFeeOnTheExchange = async (apiClient: USDMClient, { symbol, entryOrderId }: TradeExecution): Promise<number> => {
  if (!entryOrderId) return 0;
  try {
    const fee = await getOrderEntryFee(apiClient, symbol, entryOrderId);
    return fee && fee.entryFee > 0 ? feeInQuoteAsset(symbol, { amount: fee.entryFee, asset: fee.commissionAsset }) : 0;
  } catch {
    return 0;
  }
};

export async function verifyAlgoFillProcessed(
  ctx: UserStreamContext,
  walletId: string,
  executionId: string,
  symbol: string,
  side: PositionSide,
  openedAt: number,
  exitReason: string
): Promise<void> {
  try {
    const [execution] = await db.select().from(tradeExecutions).where(executionWhileOpen(executionId)).limit(1);

    if (!execution) return;

    logger.warn(
      { walletId, executionId, symbol, exitReason },
      '[FuturesUserStream] ! Position still open 10s after algo trigger - fetching fill from REST API'
    );

    const apiClient = ctx.connections.get(walletId)?.apiClient;
    if (!apiClient) {
      logger.error({ walletId, executionId }, '[FuturesUserStream] No API client for delayed verification - falling back to position sync');
      const wallet = await ctx.getCachedWallet(walletId);
      if (wallet) await positionSyncService.syncWallet(wallet);
      return;
    }

    const isStillHeld = await readIfStillHeld(apiClient, execution);
    if (isStillHeld) {
      logger.warn({ walletId, executionId, symbol }, '[FuturesUserStream] Entry still held on the exchange after an algo trigger - the trade stays open');
      if (execution.stopLoss ?? execution.takeProfit) ctx.scheduleDebouncedSlTpUpdate(executionId, walletId, symbol);
      return;
    }

    const closingTrade = isStillHeld === null ? null : await getLastClosingTrade(apiClient, symbol, side, openedAt);

    if (!closingTrade) {
      logger.warn({ walletId, executionId, symbol }, '[FuturesUserStream] No closing trade found yet - scheduling retry');
      setTimeout(() => {
        void ctx.verifyAlgoFillProcessed(walletId, executionId, symbol, side, openedAt, exitReason);
      }, FILL_NOT_FOUND_RETRY_MS);
      return;
    }

    const exitPrice = closingTrade.price;
    const exitFee = closingTrade.commission;
    const entryPrice = parseFloat(execution.entryPrice);
    const quantity = parseFloat(execution.quantity);
    const leverage = execution.leverage ?? 1;
    const storedEntryFee = await convertStoredEntryFee(apiClient, execution);
    const entryFee = storedEntryFee === 0 ? await readEntryFeeOnTheExchange(apiClient, execution) : storedEntryFee;

    const accumulatedFunding = parseFloat(execution.accumulatedFunding ?? '0');

    const pnlResult = calculatePnl({
      entryPrice,
      exitPrice,
      quantity,
      side,
      marketType: 'FUTURES',
      leverage,
      accumulatedFunding,
      entryFee,
      exitFee,
    });
    const partialClosePnl = parseFloat(execution.partialClosePnl ?? '0');
    const pnl = pnlResult.netPnl + partialClosePnl;
    const pnlPercent = pnlResult.pnlPercent;
    const totalFees = entryFee + exitFee;

    const closeResult = await db
      .update(tradeExecutions)
      .set({
        status: 'closed',
        exitPrice: exitPrice.toString(),
        closedAt: new Date(),
        pnl: pnl.toString(),
        pnlPercent: pnlPercent.toString(),
        fees: totalFees.toString(),
        entryFee: entryFee.toString(),
        ...(execution.commissionAsset ? { commissionAsset: quoteAssetOfFuturesSymbol(symbol) } : {}),
        exitFee: exitFee.toString(),
        exitSource: 'ALGO_VERIFICATION',
        exitReason,
        stopLossAlgoId: null,
        stopLossOrderId: null,
        takeProfitAlgoId: null,
        takeProfitOrderId: null,
        trailingStopAlgoId: null,
        updatedAt: new Date(),
      })
      .where(executionWhileOpen(executionId))
      .returning({ id: tradeExecutions.id });

    if (closeResult.length === 0) {
      logger.info({ executionId }, '[FuturesUserStream] Position already closed by ORDER_TRADE_UPDATE - verification no-op');
      return;
    }

    cancelOrdersLinkedDuringTheClose(execution);
    void cancelStoredProtectionOrders(apiClient, execution);

    await syncAndBroadcastLiveWalletSnapshot({ db }, { id: walletId, userId: execution.userId }, apiClient);

    binancePriceStreamService.invalidateExecutionCache(symbol);

    emitPositionClosedEvents({
      walletId,
      execution,
      symbol,
      exitPrice,
      pnl,
      pnlPercent,
      exitReason,
    });

    const wsService = getWebSocketService();
    if (wsService) {
      emitPositionClosedToast(wsService, walletId, {
        executionId,
        symbol,
        side: execution.side,
        exitPrice,
        pnl,
        pnlPercent,
        exitReason,
        source: 'ALGO_VERIFY',
      });
    }

    logger.warn(
      {
        executionId,
        symbol,
        exitPrice: exitPrice.toFixed(4),
        pnl: pnl.toFixed(2),
        pnlPercent: pnlPercent.toFixed(2),
        exitReason,
      },
      '[FuturesUserStream] ! Position closed via ALGO_VERIFICATION (ORDER_TRADE_UPDATE was missed)'
    );

    void ctx.cancelPendingEntryOrders(walletId, symbol, executionId);

    setTimeout(() => {
      void Promise.resolve(ctx.closeResidualPosition(walletId, symbol, executionId))
        .then(() => ctx.cancelPendingEntryOrders(walletId, symbol, executionId));
    }, SECOND_CLEANUP_DELAY_MS);
  } catch (error) {
    logger.error(
      { executionId, symbol, error: serializeError(error) },
      '[FuturesUserStream] Error in algo fill verification'
    );
  }
}

export const cancelRestingOrdersOfTheApp = async (apiClient: USDMClient, walletId: string, symbol: string): Promise<void> => {
  const openOrders = await readOpenOrdersByOrigin(apiClient, symbol);
  if (!openOrders) {
    logger.warn({ walletId, symbol }, '[FuturesUserStream] Open orders of the symbol not read after close - no order cancelled');
    return;
  }

  const entriesAfterTheRead = await db
    .select()
    .from(tradeExecutions)
    .where(
      and(
        eq(tradeExecutions.walletId, walletId),
        eq(tradeExecutions.symbol, symbol),
        inArray(tradeExecutions.status, ['open', 'pending']),
        eq(tradeExecutions.marketType, 'FUTURES')
      )
    );

  if (entriesAfterTheRead.some((entry) => entry.status === 'open')) {
    logger.warn({ walletId, symbol }, '[FuturesUserStream] An entry opened on the symbol during the cleanup - no order cancelled');
    return;
  }

  const orderIdsOfPendingEntries = new Set(
    entriesAfterTheRead.flatMap((pending) => [
      ...(pending.entryOrderId ? [pending.entryOrderId] : []),
      ...storedProtectionOrdersOf(pending).map((order) => order.orderId),
    ])
  );
  const ordersToCancel = openOrders.placedByTheApp.filter((order) => !orderIdsOfPendingEntries.has(order.orderId));
  await Promise.all(ordersToCancel.map((order) => cancelExchangeOrder(apiClient, order)));

  logger.info(
    { walletId, symbol, cancelled: ordersToCancel.length, placedOutsideTheApp: openOrders.placedOutsideTheApp.length },
    '[FuturesUserStream] Cancelled the open orders the app placed on the symbol after close'
  );
};

const hasEntryOpenedAfterTheClose = async (executionId: string, openEntries: TradeExecution[]): Promise<boolean> => {
  const [closedEntry] = await db
    .select({ closedAt: tradeExecutions.closedAt })
    .from(tradeExecutions)
    .where(eq(tradeExecutions.id, executionId))
    .limit(1);
  const closedAt = closedEntry?.closedAt;
  return !!closedAt && openEntries.some((entry) => entry.openedAt >= closedAt);
};

export async function closeResidualPosition(
  ctx: UserStreamContext,
  walletId: string,
  symbol: string,
  executionId: string
): Promise<void> {
  try {
    const apiClient = ctx.connections.get(walletId)?.apiClient;
    if (!apiClient) return;

    const position = await getPosition(apiClient, symbol);
    const positionAmt = position ? parseFloat(position.positionAmt) : 0;

    const otherOpen = await db
      .select()
      .from(tradeExecutions)
      .where(futuresExecutionsOfSymbol({ walletId, symbol, status: 'open' }));

    if (await hasEntryOpenedAfterTheClose(executionId, otherOpen)) {
      logger.info({ walletId, symbol, executionId }, '[FuturesUserStream] An entry opened after this close - nothing left to clean up');
      return;
    }

    const [firstOrphan, ...otherOrphans] = otherOpen;
    if (firstOrphan) {
      if (positionAmt !== 0) return;
      logger.warn(
        { walletId, symbol, executionId, orphanedCount: otherOpen.length },
        '[FuturesUserStream] Binance position is zero but sibling executions remain open - closing all'
      );
      await closeOrphanedSiblings({ apiClient, walletId, symbol }, [firstOrphan, ...otherOrphans]);
      await cancelRestingOrdersOfTheApp(apiClient, walletId, symbol);
      return;
    }

    if (positionAmt !== 0) {
      logger.warn(
        { walletId, symbol, executionId, positionAmt },
        '[FuturesUserStream] Position still on the exchange after a close - no order sent or cancelled, left for the position sync'
      );
      return;
    }

    await cancelRestingOrdersOfTheApp(apiClient, walletId, symbol);
  } catch (error) {
    logger.error(
      { walletId, symbol, executionId, error: serializeError(error) },
      '[FuturesUserStream] Failed to close residual position'
    );
  }
}
