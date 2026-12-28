import type { PositionSide } from '@marketmind/types';
import type { USDMClient } from 'binance';
import { calculateTotalFees } from '@marketmind/types';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { db } from '../../db';
import { tradeExecutions, wallets } from '../../db/schema';
import { calculatePnl } from '@marketmind/utils';
import { convertStoredEntryFee, feeInQuoteAsset, quoteAssetOfFuturesSymbol } from '../commission-in-quote-asset';
import { getOrderEntryFee, getLastClosingTrade, getAllTradeFeesForPosition, getPosition } from '../binance-futures-client';
import { roundToDecimals } from '../../utils/formatters';
import { logger, serializeError } from '../logger';
import { positionSyncService } from '../position-sync';
import { binancePriceStreamService } from '../binance-price-stream';
import { getWebSocketService } from '../websocket';
import { getPositionEventBus } from '../scalping/position-event-bus';
import type { UserStreamContext } from './types';
import { emitPositionClosedEvents } from '../wallet-broadcast';
import { syncAndBroadcastLiveWalletSnapshot } from '../wallet-snapshot';
import { emitPositionClosedToast } from './emit-position-toast';
import { sizeOnSide } from './fill-reports';
import { readOpenOrdersByOrigin } from './app-placed-orders';
import { cancelExchangeOrder, storedProtectionOrdersOf } from './cancel-exchange-orders';
import { cancelStoredProtectionOrders } from './orders-after-close';
import { cancelOrdersLinkedDuringTheClose } from './protection-link-write';

const isEntryStillHeld = async (apiClient: USDMClient, execution: typeof tradeExecutions.$inferSelect): Promise<boolean> => {
  const { id, walletId, symbol, side } = execution;
  const otherEntries = await db
    .select({ quantity: tradeExecutions.quantity })
    .from(tradeExecutions)
    .where(and(
      eq(tradeExecutions.walletId, walletId),
      eq(tradeExecutions.symbol, symbol),
      eq(tradeExecutions.side, side),
      eq(tradeExecutions.status, 'open'),
      eq(tradeExecutions.marketType, 'FUTURES'),
      ne(tradeExecutions.id, id)
    ));
  const position = await getPosition(apiClient, symbol);
  const sizeOfOtherEntries = otherEntries.reduce((sum, { quantity }) => sum + parseFloat(quantity), 0);
  return roundToDecimals(sizeOnSide(parseFloat(position?.positionAmt ?? '0'), side) - sizeOfOtherEntries) > 0;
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
    const [execution] = await db
      .select()
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.id, executionId),
          eq(tradeExecutions.status, 'open')
        )
      )
      .limit(1);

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

    const isStillHeld = await isEntryStillHeld(apiClient, execution).catch((error: unknown) => {
      logger.warn({ walletId, executionId, symbol, error: serializeError(error) }, '[FuturesUserStream] Position not read after an algo trigger - scheduling retry');
      return null;
    });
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
      }, 10_000);
      return;
    }

    const exitPrice = closingTrade.price;
    const exitFee = closingTrade.commission;
    const entryPrice = parseFloat(execution.entryPrice);
    const quantity = parseFloat(execution.quantity);
    const leverage = execution.leverage ?? 1;
    let entryFee = await convertStoredEntryFee(apiClient, execution);

    if (entryFee === 0 && execution.entryOrderId) {
      try {
        const feeResult = await getOrderEntryFee(apiClient, symbol, execution.entryOrderId);
        if (feeResult && feeResult.entryFee > 0) entryFee = feeInQuoteAsset(symbol, { amount: feeResult.entryFee, asset: feeResult.commissionAsset });
      } catch (_e) { /* entry fee fetch is best-effort */ }
    }

    const accumulatedFunding = parseFloat(execution.accumulatedFunding ?? '0');

    const pnlResult = calculatePnl({
      entryPrice,
      exitPrice,
      quantity,
      side,
      marketType: 'FUTURES',
      leverage,
      accumulatedFunding,
      entryFee: entryFee,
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
      .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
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
      exitReason: exitReason ?? 'STOP_LOSS',
    });

    const wsService = getWebSocketService();
    if (wsService) {
      emitPositionClosedToast(wsService, walletId, {
        executionId: execution.id,
        symbol,
        side: execution.side,
        exitPrice,
        pnl,
        pnlPercent,
        exitReason: exitReason ?? 'STOP_LOSS',
        source: 'ALGO_VERIFY',
      });
    }

    getPositionEventBus().emitPositionClosed({
      walletId,
      symbol,
      side: execution.side,
      pnl,
      executionId,
    });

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
      void ctx.closeResidualPosition(walletId, symbol, executionId);
    }, 3000);
  } catch (error) {
    logger.error(
      { executionId, symbol, error: serializeError(error) },
      '[FuturesUserStream] Error in algo fill verification'
    );
  }
}

const cancelRestingOrdersOfTheApp = async (apiClient: USDMClient, walletId: string, symbol: string): Promise<void> => {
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
    const positionAmt = position ? parseFloat(String(position.positionAmt)) : 0;

    const otherOpen = await db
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

    const [closedEntry] = await db
      .select({ closedAt: tradeExecutions.closedAt })
      .from(tradeExecutions)
      .where(eq(tradeExecutions.id, executionId))
      .limit(1);
    const closedAt = closedEntry?.closedAt;
    if (closedAt && otherOpen.some((entry) => entry.openedAt >= closedAt)) {
      logger.info({ walletId, symbol, executionId }, '[FuturesUserStream] An entry opened after this close - nothing left to clean up');
      return;
    }

    if (otherOpen.length > 0 && positionAmt === 0) {
      logger.warn(
        { walletId, symbol, executionId, orphanedCount: otherOpen.length },
        '[FuturesUserStream] Binance position is zero but sibling executions remain open - closing all'
      );

      const protectionOrderCancels = Promise.all(otherOpen.map((orphan) => cancelStoredProtectionOrders(apiClient, orphan)));

      let actualExitPrice: number | null = null;
      try {
        const firstOrphan = otherOpen[0]!;
        const side = firstOrphan.side === 'LONG' ? 'LONG' : 'SHORT';
        const openedAt = firstOrphan.createdAt ? new Date(firstOrphan.createdAt).getTime() : Date.now() - 86_400_000;
        const fees = await getAllTradeFeesForPosition(apiClient, symbol, side, openedAt, undefined, firstOrphan.entryOrderId, firstOrphan.exitOrderId);
        if (fees && fees.exitPrice > 0) actualExitPrice = fees.exitPrice;
      } catch (feeErr) {
        logger.warn({ walletId, symbol, error: serializeError(feeErr) }, '[FuturesUserStream] Failed to fetch trade fees for orphaned siblings');
      }

      const [wallet] = await db.select().from(wallets).where(eq(wallets.id, walletId)).limit(1);
      if (wallet) await syncAndBroadcastLiveWalletSnapshot({ db }, wallet, apiClient);

      for (const orphan of otherOpen) {
        try {
          const entryPrice = parseFloat(orphan.entryPrice);
          const quantity = parseFloat(orphan.quantity);
          const exitPrice = actualExitPrice ?? entryPrice;
          const accumulatedFunding = parseFloat(orphan.accumulatedFunding ?? '0');
          const actualEntryFee = await convertStoredEntryFee(apiClient, orphan);
          const estimatedExitFee = calculateTotalFees(entryPrice * quantity, exitPrice * quantity, { marketType: 'FUTURES' }).exitFee;

          const pnlResult = calculatePnl({
            entryPrice,
            exitPrice,
            quantity,
            side: orphan.side,
            marketType: 'FUTURES',
            leverage: orphan.leverage ?? 1,
            accumulatedFunding,
            ...(actualEntryFee > 0 ? { entryFee: actualEntryFee, exitFee: estimatedExitFee } : {}),
          });
          const partialClosePnl = parseFloat(orphan.partialClosePnl ?? '0');
          const pnl = pnlResult.netPnl + partialClosePnl;
          const totalFees = pnlResult.totalFees;

          const closeResult = await db
            .update(tradeExecutions)
            .set({
              status: 'closed',
              exitPrice: exitPrice.toString(),
              closedAt: new Date(),
              pnl: pnl.toString(),
              pnlPercent: pnlResult.pnlPercent.toString(),
              fees: totalFees.toString(),
              entryFee: actualEntryFee.toString(),
              ...(orphan.commissionAsset ? { commissionAsset: quoteAssetOfFuturesSymbol(symbol) } : {}),
              exitFee: (totalFees - actualEntryFee).toString(),
              exitSource: 'EXCHANGE_SYNC',
              exitReason: 'STOP_LOSS',
              stopLossAlgoId: null,
              stopLossOrderId: null,
              takeProfitAlgoId: null,
              takeProfitOrderId: null,
              updatedAt: new Date(),
            })
            .where(and(eq(tradeExecutions.id, orphan.id), eq(tradeExecutions.status, 'open')))
            .returning({ id: tradeExecutions.id });

          if (closeResult.length === 0) continue;
          cancelOrdersLinkedDuringTheClose(orphan);

          binancePriceStreamService.invalidateExecutionCache(symbol);

          emitPositionClosedEvents({
            walletId,
            execution: orphan,
            symbol,
            exitPrice,
            pnl,
            pnlPercent: pnlResult.pnlPercent,
            exitReason: 'STOP_LOSS',
          });

          const wsService = getWebSocketService();
          if (wsService) {
            emitPositionClosedToast(wsService, walletId, {
              executionId: orphan.id,
              symbol,
              side: orphan.side,
              exitPrice,
              pnl,
              pnlPercent: pnlResult.pnlPercent,
              exitReason: 'STOP_LOSS',
              source: 'ORPHAN_CLEANUP',
            });
          }

          getPositionEventBus().emitPositionClosed({
            walletId,
            symbol,
            side: orphan.side,
            pnl,
            executionId: orphan.id,
          });

          logger.info(
            { executionId: orphan.id, symbol, exitPrice: exitPrice.toFixed(2), pnl: pnl.toFixed(2) },
            '[FuturesUserStream] Orphaned sibling execution closed (Binance position was zero)'
          );
        } catch (orphanErr) {
          logger.error(
            { executionId: orphan.id, symbol, error: serializeError(orphanErr) },
            '[FuturesUserStream] Failed to close orphaned sibling execution'
          );
        }
      }

      await protectionOrderCancels;
      await cancelRestingOrdersOfTheApp(apiClient, walletId, symbol);
      return;
    }

    if (otherOpen.length > 0) return;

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
