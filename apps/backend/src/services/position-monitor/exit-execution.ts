import type { ExitReason, PositionSide, MarketType } from '@marketmind/types';
import { calculateTotalFees } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import type { TradeExecution, Wallet } from '../../db/schema';
import { tradeExecutions, wallets } from '../../db/schema';
import { getFuturesClient, getSpotClient } from '../../exchange';
import { calculateNotional, calculateGrossPnl, formatQuantityForBinance, roundToDecimals } from '../../utils/formatters';
import { serializeError } from '../../utils/errors';
import { isLiveWallet } from '../../utils/trading-validation';
import { getMinNotionalFilterService } from '../auto-trading/min-notional-filter';
import { isPaperWallet } from '../binance/binance-client';
import { createBinanceFuturesClient } from '../binance/binance-futures-client';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { cancelAllProtectionOrders } from '../protection/protection-orders';
import { readSizeLeftOfEntry } from '../position-sync/entry-on-the-exchange';
import { logger } from '../../logging/logger';
import { strategyPerformanceService } from '../executions/strategy-performance';
import { QUANTITY_TOLERANCE } from '../position-sync/position-sync-open-entries';
import { recordExitOrder } from '../trading/exit-order-record';
import { closeExecutionAndBroadcast } from '../wallets/wallet-broadcast';
import { isLiveBinanceFuturesWallet, isLiveBinanceSpotWallet, refreshLiveBinanceFuturesWalletBalance } from '../wallets/wallet-snapshot';
import { getWebSocketService } from '../websocket';
import { autoTradingScheduler } from '../auto-trading/auto-trading-scheduler';
import { quoteAssetOfFuturesSymbol, storedEntryFeeInQuoteAsset } from '../wallets/commission-in-quote-asset';
import { isFillOfTriggeredAlgoAwaited } from '../user-stream/exit-order-memory';
import { cancelStoredProtectionOrders } from '../user-stream/orders-after-close';
import { fetchActualFeesFromExchange, fetchMissingEntryFee, recalcPnl } from './fee-reconciliation';

export type AutomaticExitReason = Extract<ExitReason, 'STOP_LOSS' | 'TAKE_PROFIT' | 'EXIT_SIGNAL' | 'MAX_BARS'>;

const processingExits = new Set<string>();


const hasOwnOrderTriggered = ({ marketType, exitReason }: TradeExecution): boolean =>
  marketType === 'FUTURES' && (exitReason === 'STOP_LOSS' || exitReason === 'TAKE_PROFIT');

const isWholeEntryStillHeld = async (wallet: Wallet, execution: TradeExecution): Promise<boolean> => {
  const { id, symbol, quantity } = execution;
  if (isFillOfTriggeredAlgoAwaited(id)) return false;
  try {
    const sizeLeft = await readSizeLeftOfEntry(createBinanceFuturesClient(wallet), execution);
    return sizeLeft >= parseFloat(quantity) - QUANTITY_TOLERANCE;
  } catch (error) {
    logger.warn({ executionId: id, symbol, error: serializeError(error) }, '[PositionMonitor] Position not read after an order of the trade triggered');
    return false;
  }
};

const createExitOrder = async (
  wallet: Wallet,
  symbol: string,
  quantity: number,
  side: PositionSide,
  marketType: MarketType = 'FUTURES'
): Promise<{ orderId: string; filledPrice: number | null }> => {
  const orderSide = side === 'LONG' ? 'SELL' : 'BUY';

  const minNotionalFilter = getMinNotionalFilterService();
  const symbolFilters = await minNotionalFilter.getSymbolFilters(marketType);
  const filters = symbolFilters.get(symbol);
  const stepSize = filters?.stepSize?.toString();
  const formattedQuantity = parseFloat(formatQuantityForBinance(quantity, stepSize));

  logger.info({ symbol, originalQuantity: quantity, formattedQuantity, stepSize }, 'Formatting quantity for exit order');

  if (marketType === 'FUTURES') {
    const client = getFuturesClient(wallet);
    const order = await client.submitOrder({
      symbol,
      side: orderSide,
      type: 'MARKET',
      quantity: String(formattedQuantity),
      reduceOnly: true,
      newOrderRespType: 'RESULT',
    });

    logger.info({
      orderId: order.orderId,
      symbol,
      side: orderSide,
      quantity: formattedQuantity,
      avgPrice: order.avgPrice,
      executedQty: order.executedQty,
      marketType: 'FUTURES',
    }, 'Futures exit order created');

    await recordExitOrder({ wallet, marketType, order });

    return { orderId: order.orderId, filledPrice: Number(order.avgPrice) || null };
  }

  const client = getSpotClient(wallet);
  const order = await client.submitOrder({
    symbol,
    side: orderSide,
    type: 'MARKET',
    quantity: formattedQuantity,
  });

  logger.info({
    orderId: order.orderId,
    symbol,
    side: orderSide,
    quantity: formattedQuantity,
    marketType: 'SPOT',
  }, 'Spot exit order created');

  await recordExitOrder({ wallet, marketType, order });

  return { orderId: order.orderId, filledPrice: null };
};

export const executeExit = async (
  execution: TradeExecution,
  exitPrice: number,
  reason: AutomaticExitReason
): Promise<void> => {
  if (processingExits.has(execution.id)) return;

  processingExits.add(execution.id);

  try {
    const currentExecution = await db.query.tradeExecutions.findFirst({
      where: eq(tradeExecutions.id, execution.id),
    });

    if (currentExecution?.status !== 'open') {
      logger.trace({
        executionId: execution.id,
        status: currentExecution?.status,
      }, 'Skipping exit - position already closed or not found');
      return;
    }

    const [wallet] = await db
      .select()
      .from(wallets)
      .where(eq(wallets.id, execution.walletId))
      .limit(1);

    if (!wallet) throw new Error(`Wallet not found: ${execution.walletId}`);

    const shouldExecuteReal = !isPaperWallet(wallet);
    if (execution.marketType === 'SPOT' && (isLiveBinanceSpotWallet(wallet) || isLiveWallet(wallet))) {
      logger.trace({ executionId: execution.id, symbol: execution.symbol, reason }, 'Spot trades on an exchange leave by the orders placed there - no exit sent');
      return;
    }

    if (shouldExecuteReal) {
      const hasExchangeSLProtection = currentExecution.stopLossAlgoId ?? currentExecution.stopLossOrderId;
      const hasExchangeTPProtection = currentExecution.takeProfitAlgoId ?? currentExecution.takeProfitOrderId;

      if ((reason === 'STOP_LOSS' && hasExchangeSLProtection) ||
        (reason === 'TAKE_PROFIT' && hasExchangeTPProtection)) {
        logger.trace({
          executionId: execution.id,
          symbol: execution.symbol,
          reason,
          stopLossAlgoId: currentExecution.stopLossAlgoId,
          takeProfitAlgoId: currentExecution.takeProfitAlgoId,
        }, 'Deferring to exchange-side protection order - exchange will handle exit');
        return;
      }
    }

    if (shouldExecuteReal && hasOwnOrderTriggered(currentExecution) && !(await isWholeEntryStillHeld(wallet, currentExecution))) {
      logger.info({ executionId: execution.id, symbol: execution.symbol, reason }, '[PositionMonitor] An order of the trade triggered and the exchange does not show the whole entry as held - no exit sent');
      return;
    }

    const quantity = parseFloat(execution.quantity);
    if (quantity === 0) {
      logger.warn({ executionId: execution.id }, 'Cannot execute exit for zero quantity position');
      return;
    }

    const entryPrice = parseFloat(execution.entryPrice);
    const grossPnl = calculateGrossPnl(entryPrice, exitPrice, quantity, execution.side);

    const exitValue = calculateNotional(exitPrice, quantity);
    const marketType = execution.marketType === 'FUTURES' ? 'FUTURES' : 'SPOT';
    const readsFeesFromExchange = shouldExecuteReal && marketType === 'FUTURES';
    const actualEntryFeeFromRecord = readsFeesFromExchange ? storedEntryFeeInQuoteAsset(currentExecution) : parseFloat(currentExecution.entryFee ?? '0');
    const { exitFee: estimatedExitFee } = calculateTotalFees(0, exitValue, { marketType });
    const totalFees = actualEntryFeeFromRecord + estimatedExitFee;
    const accumulatedFunding = parseFloat(currentExecution.accumulatedFunding ?? '0');
    const pnl = roundToDecimals(grossPnl - totalFees + accumulatedFunding, 8);

    const pnlPercent = roundToDecimals(((exitPrice - entryPrice) / entryPrice) * 100, 4);
    const adjustedPnlPercent = execution.side === 'LONG' ? pnlPercent : -pnlPercent;

    let exitOrderId: string | null = null;
    let filledPrice: number | null = null;
    let positionSyncedFromExchange = false;

    if (!shouldExecuteReal) {
      logger.info({
        executionId: execution.id,
        symbol: execution.symbol,
        walletType: wallet.walletType,
        reason,
      }, 'Paper mode: simulating exit order');
    } else {
      try {
        ({ orderId: exitOrderId, filledPrice } = await createExitOrder(
          wallet,
          execution.symbol,
          quantity,
          execution.side,
          marketType
        ));
      } catch (orderError) {
        const errorMessage = serializeError(orderError);
        const errorCode = (orderError as Record<string, unknown>)?.['code'];
        if (errorMessage.includes('ReduceOnly Order is rejected') || errorCode === -2022) {
          logger.warn({
            executionId: execution.id,
            symbol: execution.symbol,
            side: execution.side,
            reason,
          }, 'Position not found on exchange (ReduceOnly rejected) - marking as synced closed');
          positionSyncedFromExchange = true;
        } else {
          throw orderError;
        }
      }
    }

    let actualExitPrice = exitPrice;
    let actualFees = totalFees;
    let actualPnl = pnl;
    let actualPnlPercent = adjustedPnlPercent;
    let actualEntryFee = actualEntryFeeFromRecord;
    let actualExitFee = estimatedExitFee;

    if (filledPrice !== null) {
      actualExitPrice = filledPrice;
      actualExitFee = calculateTotalFees(0, calculateNotional(filledPrice, quantity), { marketType }).exitFee;
      actualFees = actualEntryFee + actualExitFee;
      ({ pnl: actualPnl, pnlPercent: actualPnlPercent } = recalcPnl(entryPrice, filledPrice, quantity, execution.side, actualFees, accumulatedFunding));
    }

    if (positionSyncedFromExchange && marketType === 'FUTURES') {
      const result = await fetchActualFeesFromExchange(
        wallet, execution, entryPrice, exitPrice, quantity,
        accumulatedFunding, actualEntryFeeFromRecord, estimatedExitFee
      );
      actualExitPrice = result.actualExitPrice;
      actualEntryFee = result.actualEntryFee;
      actualExitFee = result.actualExitFee;
      actualFees = result.actualFees;
      actualPnl = result.actualPnl;
      actualPnlPercent = result.actualPnlPercent;
    }

    if (actualEntryFee === 0 && !positionSyncedFromExchange && marketType === 'FUTURES' && execution.entryOrderId && !isPaperWallet(wallet)) {
      const result = await fetchMissingEntryFee(wallet, execution, {
        actualEntryFee, actualExitFee, actualExitPrice, accumulatedFunding, entryPrice, quantity,
      });
      actualEntryFee = result.actualEntryFee;
      actualFees = result.actualFees;
      actualPnl = result.actualPnl;
    }

    const exitSource = positionSyncedFromExchange ? 'EXCHANGE_SYNC' : 'ALGORITHM';
    const exchangeReportsBalance = isLiveBinanceFuturesWallet(wallet);

    const close = await closeExecutionAndBroadcast(execution, {
      exitPrice: actualExitPrice,
      exitOrderId,
      pnl: actualPnl + parseFloat(currentExecution.partialClosePnl ?? '0'),
      pnlPercent: actualPnlPercent,
      fees: actualFees,
      entryFee: actualEntryFee,
      ...(readsFeesFromExchange && currentExecution.commissionAsset ? { commissionAsset: quoteAssetOfFuturesSymbol(execution.symbol) } : {}),
      exitFee: actualExitFee,
      exitSource,
      exitReason: reason,
    }, { exchangeReportsBalance, balanceChange: actualPnl });

    if (!close.closed) {
      // Race-loss — another process (user-stream handler or position-sync)
      // already closed this exec. Their balance broadcast and emit
      // covered the renderer; we only skip the downstream cleanup.
      return;
    }

    if (exchangeReportsBalance) await refreshLiveBinanceFuturesWalletBalance({ db }, wallet);

    binancePriceStreamService.invalidateExecutionCache(execution.symbol);

    const isLiveFuturesTrade = exchangeReportsBalance && marketType === 'FUTURES';
    if (isLiveFuturesTrade) {
      try {
        await cancelStoredProtectionOrders(createBinanceFuturesClient(wallet), currentExecution, { quickAttempts: 1 });
      } catch (cancelError) {
        logger.error({ executionId: execution.id, symbol: execution.symbol, error: serializeError(cancelError) }, '[PositionMonitor] Protection orders of a closed trade not cancelled');
      }
    }

    const hasProtectionOrders = execution.stopLossAlgoId ?? execution.stopLossOrderId ??
      execution.takeProfitAlgoId ?? execution.takeProfitOrderId;

    if (hasProtectionOrders && !isPaperWallet(wallet) && !isLiveFuturesTrade) {
      try {
        await cancelAllProtectionOrders({
          wallet,
          symbol: execution.symbol,
          marketType: execution.marketType === 'FUTURES' ? 'FUTURES' : 'SPOT',
          stopLossAlgoId: execution.stopLossAlgoId,
          stopLossOrderId: execution.stopLossOrderId,
          takeProfitAlgoId: execution.takeProfitAlgoId,
          takeProfitOrderId: execution.takeProfitOrderId,
        });
        logger.info({
          executionId: execution.id,
          symbol: execution.symbol,
          stopLossAlgoId: execution.stopLossAlgoId,
          takeProfitAlgoId: execution.takeProfitAlgoId,
        }, '[PositionMonitor] Cancelled remaining protection orders after position exit');
      } catch (cancelError) {
        logger.warn({
          executionId: execution.id,
          symbol: execution.symbol,
          error: serializeError(cancelError),
        }, '[PositionMonitor] Failed to cancel protection orders - they may have already been filled or cancelled');
      }
    }

    const previousBalance = parseFloat(wallet.currentBalance ?? '0');
    const expectedNewBalance = roundToDecimals(previousBalance + actualPnl, 8);
    logger.info({
      executionId: execution.id,
      symbol: execution.symbol,
      exitSource,
      reason,
      exitPrice: actualExitPrice,
      entryPrice,
      quantity,
      pnl: actualPnl.toFixed(2),
      pnlPercent: actualPnlPercent.toFixed(2),
      expectedNewBalance: expectedNewBalance.toFixed(2),
      isPaperTrading: isPaperWallet(wallet),
      positionSyncedFromExchange,
    }, positionSyncedFromExchange
      ? '[PositionMonitor] Position closed (synced from exchange - position not found)'
      : '[PositionMonitor] Position closed automatically');

    const wsService = getWebSocketService();
    if (wsService) {
      const isProfit = actualPnl > 0;
      const side = execution.side;
      const sideLabel = side === 'LONG' ? 'Long' : 'Short';

      let title: string;
      if (reason === 'TAKE_PROFIT') {
        title = 'Take Profit';
      } else if (reason === 'EXIT_SIGNAL') {
        title = 'Strategy exit';
      } else if (reason === 'MAX_BARS') {
        title = 'Time limit reached';
      } else if (isProfit) {
        title = '✓ Stop Loss (Profit)';
      } else {
        title = '✗ Stop Loss';
      }

      const pnlSign = actualPnl >= 0 ? '+' : '';
      const body = `${sideLabel} ${execution.symbol}: ${pnlSign}$${actualPnl.toFixed(2)} (${pnlSign}${actualPnlPercent.toFixed(2)}%)`;

      // Toast lives here (not in the helper) because the copy is
      // exit-source-specific. closeExecutionAndBroadcast already fired
      // the order:update + position:closed pair.
      wsService.emitTradeNotification(execution.walletId, {
        type: 'POSITION_CLOSED',
        title,
        body,
        urgency: isProfit ? 'normal' : 'critical',
        data: {
          executionId: execution.id,
          symbol: execution.symbol,
          side,
          entryPrice: entryPrice.toString(),
          exitPrice: actualExitPrice.toString(),
          pnl: actualPnl.toString(),
          pnlPercent: actualPnlPercent.toString(),
          exitReason: reason,
        },
      });
    }

    await strategyPerformanceService.updatePerformance(execution.id);

    if (autoTradingScheduler.isWalletPaused(execution.walletId)) {
      autoTradingScheduler.resumeWatchersForWallet(execution.walletId);
      logger.info({ walletId: execution.walletId }, '[PositionMonitor] Resumed watchers after position exit');
    }
  } catch (error) {
    logger.error({
      executionId: execution.id,
      reason,
      error: serializeError(error),
    }, 'Failed to execute exit');
    throw error;
  } finally {
    processingExits.delete(execution.id);
  }
};
