import { calculateTotalFees, type MarketType } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import type { TradeExecution, Wallet } from '../../db/schema';
import { tradeExecutions, wallets } from '../../db/schema';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';
import { calculateNotional, roundToDecimals } from '../../utils/formatters';
import { isLiveWallet } from '../../utils/trading-validation';
import { isPaperWallet } from '../binance/binance-client';
import { createBinanceFuturesClient } from '../binance/binance-futures-client';
import { binancePriceStreamService } from '../binance/binance-price-stream';
import { strategyPerformanceService } from '../executions/strategy-performance';
import { readSizeLeftOfEntry } from '../position-sync/entry-on-the-exchange';
import { QUANTITY_TOLERANCE } from '../position-sync/position-sync-open-entries';
import { cancelAllProtectionOrders } from '../protection/protection-orders';
import { isFillOfTriggeredAlgoAwaited } from '../user-stream/exit-order-memory';
import { cancelStoredProtectionOrders } from '../user-stream/orders-after-close';
import { quoteAssetOfFuturesSymbol, storedEntryFeeInQuoteAsset } from '../wallets/commission-in-quote-asset';
import { closeExecutionAndBroadcast } from '../wallets/wallet-broadcast';
import { isLiveBinanceFuturesWallet, isLiveBinanceSpotWallet, refreshLiveBinanceFuturesWalletBalance } from '../wallets/wallet-snapshot';
import { notifyAutomaticExit } from './exit-notification';
import { sendExitOrder, type ExitOrder } from './exit-order';
import { type FeeReconciliationResult, fetchActualFeesFromExchange, fetchMissingEntryFee, recalcPnl } from './fee-reconciliation';
import type { AutomaticExitReason } from './types';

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

interface Exit {
  execution: TradeExecution;
  currentExecution: TradeExecution;
  wallet: Wallet;
  reason: AutomaticExitReason;
}

interface SizedExit extends Exit {
  exitPrice: number;
  quantity: number;
  entryPrice: number;
  marketType: MarketType;
  isPaper: boolean;
}

const isLeftToTheProtectionOrder = ({ execution, currentExecution, reason }: Exit): boolean => {
  const { stopLossAlgoId, stopLossOrderId, takeProfitAlgoId, takeProfitOrderId } = currentExecution;
  const orderOfTheReason = {
    STOP_LOSS: stopLossAlgoId ?? stopLossOrderId,
    TAKE_PROFIT: takeProfitAlgoId ?? takeProfitOrderId,
    EXIT_SIGNAL: null,
    MAX_BARS: null,
  }[reason];
  if (!orderOfTheReason) return false;

  logger.trace(
    { executionId: execution.id, symbol: execution.symbol, reason, stopLossAlgoId, takeProfitAlgoId },
    'Deferring to exchange-side protection order - exchange will handle exit'
  );
  return true;
};

const isExitLeftToTheExchange = async (exit: Exit): Promise<boolean> => {
  const { execution, currentExecution, wallet, reason } = exit;
  const { id: executionId, symbol } = execution;
  if (execution.marketType === 'SPOT' && (isLiveBinanceSpotWallet(wallet) || isLiveWallet(wallet))) {
    logger.trace({ executionId, symbol, reason }, 'Spot trades on an exchange leave by the orders placed there - no exit sent');
    return true;
  }

  if (isPaperWallet(wallet)) return false;
  if (isLeftToTheProtectionOrder(exit)) return true;
  if (!hasOwnOrderTriggered(currentExecution) || await isWholeEntryStillHeld(wallet, currentExecution)) return false;

  logger.info({ executionId, symbol, reason }, '[PositionMonitor] An order of the trade triggered and the exchange does not show the whole entry as held - no exit sent');
  return true;
};

const simulateExitOrder = ({ execution, wallet, reason }: SizedExit): ExitOrder => {
  logger.info({
    executionId: execution.id,
    symbol: execution.symbol,
    walletType: wallet.walletType,
    reason,
  }, 'Paper mode: simulating exit order');
  return { exitOrderId: null, filledPrice: null, isPositionGone: false };
};

const readsFeesFromExchange = ({ isPaper, marketType }: SizedExit): boolean => !isPaper && marketType === 'FUTURES';

const resultAtPrice = (exit: SizedExit, actualExitPrice: number, actualEntryFee: number): FeeReconciliationResult => {
  const { execution, currentExecution, entryPrice, quantity, marketType } = exit;
  const { exitFee: actualExitFee } = calculateTotalFees(0, calculateNotional(actualExitPrice, quantity), { marketType });
  const actualFees = actualEntryFee + actualExitFee;
  const accumulatedFunding = parseFloat(currentExecution.accumulatedFunding ?? '0');
  const { pnl: actualPnl, pnlPercent: actualPnlPercent } = recalcPnl({
    entryPrice,
    exitPrice: actualExitPrice,
    quantity,
    side: execution.side,
    fees: actualFees,
    accumulatedFunding,
  });
  return { actualExitPrice, actualEntryFee, actualExitFee, actualFees, actualPnl, actualPnlPercent };
};

const settleResult = async (exit: SizedExit, { filledPrice, isPositionGone }: ExitOrder, entryFeeFromRecord: number): Promise<FeeReconciliationResult> => {
  const { execution, currentExecution, wallet, exitPrice, entryPrice, quantity, marketType, isPaper } = exit;
  const accumulatedFunding = parseFloat(currentExecution.accumulatedFunding ?? '0');
  const result = resultAtPrice(exit, filledPrice ?? exitPrice, entryFeeFromRecord);
  if (marketType !== 'FUTURES') return result;

  if (isPositionGone) {
    return fetchActualFeesFromExchange({
      wallet,
      execution,
      entryPrice,
      exitPrice,
      quantity,
      accumulatedFunding,
      actualEntryFeeFromRecord: entryFeeFromRecord,
      estimatedExitFee: result.actualExitFee,
    });
  }
  if (result.actualEntryFee !== 0 || !execution.entryOrderId || isPaper) return result;

  const { actualEntryFee, actualExitFee, actualExitPrice } = result;
  return {
    ...result,
    ...await fetchMissingEntryFee(wallet, execution, {
      actualEntryFee, actualExitFee, actualExitPrice, accumulatedFunding, entryPrice, quantity,
    }),
  };
};

const cancelOrdersOfTheLiveTrade = async ({ execution, currentExecution, wallet }: SizedExit): Promise<void> => {
  try {
    await cancelStoredProtectionOrders(createBinanceFuturesClient(wallet), currentExecution, { quickAttempts: 1 });
  } catch (cancelError) {
    logger.error({ executionId: execution.id, symbol: execution.symbol, error: serializeError(cancelError) }, '[PositionMonitor] Protection orders of a closed trade not cancelled');
  }
};

const cancelOtherProtectionOrders = async ({ execution, wallet, marketType, isPaper }: SizedExit): Promise<void> => {
  const { id: executionId, symbol, stopLossAlgoId, stopLossOrderId, takeProfitAlgoId, takeProfitOrderId } = execution;
  const hasProtectionOrders = stopLossAlgoId ?? stopLossOrderId ?? takeProfitAlgoId ?? takeProfitOrderId;
  if (!hasProtectionOrders || isPaper) return;

  try {
    await cancelAllProtectionOrders({ wallet, symbol, marketType, stopLossAlgoId, stopLossOrderId, takeProfitAlgoId, takeProfitOrderId });
    logger.info(
      { executionId, symbol, stopLossAlgoId, takeProfitAlgoId },
      '[PositionMonitor] Cancelled remaining protection orders after position exit'
    );
  } catch (cancelError) {
    logger.warn(
      { executionId, symbol, error: serializeError(cancelError) },
      '[PositionMonitor] Failed to cancel protection orders - they may have already been filled or cancelled'
    );
  }
};

const exitSourceOf = ({ isPositionGone }: ExitOrder): 'EXCHANGE_SYNC' | 'ALGORITHM' => (isPositionGone ? 'EXCHANGE_SYNC' : 'ALGORITHM');

const logClosedPosition = (exit: SizedExit, order: ExitOrder, { actualExitPrice, actualPnl, actualPnlPercent }: FeeReconciliationResult): void => {
  const { execution, wallet, reason, entryPrice, quantity, isPaper } = exit;
  const expectedNewBalance = roundToDecimals(parseFloat(wallet.currentBalance ?? '0') + actualPnl);
  logger.info({
    executionId: execution.id,
    symbol: execution.symbol,
    exitSource: exitSourceOf(order),
    reason,
    exitPrice: actualExitPrice,
    entryPrice,
    quantity,
    pnl: actualPnl.toFixed(2),
    pnlPercent: actualPnlPercent.toFixed(2),
    expectedNewBalance: expectedNewBalance.toFixed(2),
    isPaperTrading: isPaper,
    positionSyncedFromExchange: order.isPositionGone,
  }, order.isPositionGone
    ? '[PositionMonitor] Position closed (synced from exchange - position not found)'
    : '[PositionMonitor] Position closed automatically');
};

const exitAndClose = async (exit: SizedExit): Promise<void> => {
  const { execution, currentExecution, wallet, reason, quantity, marketType, isPaper } = exit;
  const entryFeeFromRecord = readsFeesFromExchange(exit) ? storedEntryFeeInQuoteAsset(currentExecution) : parseFloat(currentExecution.entryFee ?? '0');
  const order = isPaper ? simulateExitOrder(exit) : await sendExitOrder({ wallet, execution, quantity, marketType }, reason);
  const result = await settleResult(exit, order, entryFeeFromRecord);
  const exchangeReportsBalance = isLiveBinanceFuturesWallet(wallet);

  const close = await closeExecutionAndBroadcast(execution, {
    exitPrice: result.actualExitPrice,
    exitOrderId: order.exitOrderId,
    pnl: result.actualPnl + parseFloat(currentExecution.partialClosePnl ?? '0'),
    pnlPercent: result.actualPnlPercent,
    fees: result.actualFees,
    entryFee: result.actualEntryFee,
    ...(readsFeesFromExchange(exit) && currentExecution.commissionAsset ? { commissionAsset: quoteAssetOfFuturesSymbol(execution.symbol) } : {}),
    exitFee: result.actualExitFee,
    exitSource: exitSourceOf(order),
    exitReason: reason,
  }, { exchangeReportsBalance, balanceChange: result.actualPnl });

  if (!close.closed) return;

  if (exchangeReportsBalance) await refreshLiveBinanceFuturesWalletBalance({ db }, wallet);

  binancePriceStreamService.invalidateExecutionCache(execution.symbol);

  if (exchangeReportsBalance && marketType === 'FUTURES') await cancelOrdersOfTheLiveTrade(exit);
  else await cancelOtherProtectionOrders(exit);

  logClosedPosition(exit, order, result);
  notifyAutomaticExit(execution, reason, result);
  await strategyPerformanceService.updatePerformance(execution.id);
};

const exitOpenExecution = async (execution: TradeExecution, exitPrice: number, reason: AutomaticExitReason): Promise<void> => {
  const executionId = execution.id;
  const currentExecution = await db.query.tradeExecutions.findFirst({
    where: eq(tradeExecutions.id, executionId),
  });

  if (currentExecution?.status !== 'open') {
    logger.trace({ executionId, status: currentExecution?.status }, 'Skipping exit - position already closed or not found');
    return;
  }

  const [wallet] = await db
    .select()
    .from(wallets)
    .where(eq(wallets.id, execution.walletId))
    .limit(1);

  if (!wallet) throw new Error(`Wallet not found: ${execution.walletId}`);

  const exit: Exit = { execution, currentExecution, wallet, reason };
  if (await isExitLeftToTheExchange(exit)) return;

  const quantity = parseFloat(execution.quantity);
  if (quantity === 0) {
    logger.warn({ executionId }, 'Cannot execute exit for zero quantity position');
    return;
  }

  await exitAndClose({
    ...exit,
    exitPrice,
    quantity,
    entryPrice: parseFloat(execution.entryPrice),
    marketType: execution.marketType === 'FUTURES' ? 'FUTURES' : 'SPOT',
    isPaper: isPaperWallet(wallet),
  });
};

export const executeExit = async (
  execution: TradeExecution,
  exitPrice: number,
  reason: AutomaticExitReason
): Promise<void> => {
  if (processingExits.has(execution.id)) return;

  processingExits.add(execution.id);

  try {
    await exitOpenExecution(execution, exitPrice, reason);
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
