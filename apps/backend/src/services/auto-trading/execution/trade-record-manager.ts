import type { MarketType, TradingSetup } from '@marketmind/types';
import { getDefaultFee } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import { db } from '../../../db';
import {
  setupDetections,
  tradeExecutions,
  type Wallet,
} from '../../../db/schema';
import { serializeError } from '../../../utils/errors';
import { storedFiboLevels, usedFiboLevels, type FiboLevel } from '../../pyramiding/fibonacci-pyramid-evaluator';
import { positionMonitorService } from '../../position-monitor';
import { getWebSocketService } from '../../websocket';
import { cancelProtectionOrder, updateStopLossOrder, updateTakeProfitOrder } from '../../protection/protection-orders';
import { withProtectionTurn } from '../../protection/protection-turn';
import type { EffectiveAutoTradingConfig } from '../profile-applicator';
import { coolDownFailedEntry } from './failed-entry-cooldown';
import { linkedOrderOf, placedLegOf } from '../../user-stream/placed-protection-leg';
import { linkPlacedLegs } from '../../user-stream/protection-link-write';
import { createBinanceFuturesClient, getPosition } from '../../binance/binance-futures-client';
import { logger } from '../../../logging/logger';
import { reportUnsavedEntry } from '../../trading/automatic-entry-record';
import { forgetIntendedEntry } from '../../trading/intended-entry';
import { QUANTITY_TOLERANCE } from '../../position-sync/position-sync-open-entries';
import type { ActiveWatcher } from '../types';
import { log } from '../utils';
import { areLevelsValidAt } from '../validation/entry-levels';
import type { WatcherLogBuffer } from '../watcher-batch-logger';
import type { LiveOrderResult } from './live-order-executor';
import type { PaperOrderResult } from './paper-order-executor';
import { tradeRowOf } from './trade-row';

export const createAndExecuteTrade = async (
  watcher: ActiveWatcher,
  setup: TradingSetup,
  effectiveTakeProfit: number | undefined,
  wallet: Wallet,
  config: EffectiveAutoTradingConfig,
  dynamicSize: { quantity: number; sizePercent: number; reason?: string },
  isLiveExecution: boolean,
  logBuffer: WatcherLogBuffer,
  sameDirectionPositions: (typeof tradeExecutions.$inferSelect)[],
  executeLiveOrderFn: (executionId: string, setupId: string) => Promise<LiveOrderResult | null>,
  executePaperOrderFn: (executionId: string, setupId: string) => Promise<PaperOrderResult | null>,
  reachedFiboLevels: FiboLevel[] = []
): Promise<string | null> => {
  const setupId = `setup-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + 24);

  await db.insert(setupDetections).values({
    id: setupId,
    userId: watcher.userId,
    symbol: watcher.symbol,
    interval: watcher.interval,
    setupType: setup.type,
    direction: setup.direction,
    entryPrice: setup.entryPrice.toString(),
    stopLoss: setup.stopLoss?.toString(),
    takeProfit: setup.takeProfit?.toString(),
    confidence: Math.round(setup.confidence),
    riskReward: setup.riskRewardRatio.toString(),
    detectedAt: new Date(),
    expiresAt,
  });

  log('> Created setup detection', { setupId });

  const executionId = `exec-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  const quantityFormatted = dynamicSize.quantity.toFixed(8);
  const walletBalance = parseFloat(wallet.currentBalance ?? '0');
  const positionValue = dynamicSize.quantity * setup.entryPrice;

  log('> Final position size', {
    positionValue: positionValue.toFixed(2),
    entryPrice: setup.entryPrice,
    quantity: quantityFormatted,
    walletBalance: walletBalance.toFixed(2),
    sizePercent: dynamicSize.sizePercent.toFixed(2),
  });

  const SLIPPAGE_PERCENT = 0.1;
  const commissionRate = getDefaultFee(watcher.marketType ?? 'FUTURES', 'TAKER');
  const COMMISSION_PERCENT = commissionRate * 100;
  const slippageFactor = setup.direction === 'LONG' ? (1 + SLIPPAGE_PERCENT / 100) : (1 - SLIPPAGE_PERCENT / 100);
  const expectedEntryWithSlippage = setup.entryPrice * slippageFactor;

  let entryOrderId: string | null = null;
  let actualEntryPrice: number;
  let actualQuantity: number;
  let actualEntryFee: number | null = null;
  let stopLossOrderId: string | null = null;
  let takeProfitOrderId: string | null = null;
  let stopLossAlgoId: string | null = null;
  let takeProfitAlgoId: string | null = null;
  let stopLossIsAlgo = false;
  let takeProfitIsAlgo = false;
  let orderListId: string | null = null;
  let intendedEntryId: string | null | undefined;

  if (isLiveExecution) {
    log('> Live execution - will use actual fill price from Binance', {
      setupEntry: setup.entryPrice,
      commissionPercent: COMMISSION_PERCENT,
      direction: setup.direction,
    });
  } else {
    log('> Paper trading - entry price adjusted for simulated slippage', {
      originalEntry: setup.entryPrice,
      expectedEntry: expectedEntryWithSlippage,
      slippagePercent: SLIPPAGE_PERCENT,
      commissionPercent: COMMISSION_PERCENT,
      direction: setup.direction,
    });
  }

  const useLimit = false;

  if (isLiveExecution) {
    const liveResult = await executeLiveOrderFn(executionId, setupId);
    if (!liveResult) return null;

    entryOrderId = liveResult.entryOrderId;
    actualEntryPrice = liveResult.actualEntryPrice;
    actualQuantity = liveResult.actualQuantity;
    actualEntryFee = liveResult.actualEntryFee;
    stopLossOrderId = liveResult.stopLossOrderId;
    takeProfitOrderId = liveResult.takeProfitOrderId;
    stopLossAlgoId = liveResult.stopLossAlgoId;
    takeProfitAlgoId = liveResult.takeProfitAlgoId;
    stopLossIsAlgo = liveResult.stopLossIsAlgo;
    takeProfitIsAlgo = liveResult.takeProfitIsAlgo;
    orderListId = liveResult.orderListId;
    intendedEntryId = liveResult.intendedEntryId;
  } else {
    const paperResult = await executePaperOrderFn(executionId, setupId);
    if (!paperResult) return null;

    actualEntryPrice = paperResult.actualEntryPrice;
    actualQuantity = paperResult.actualQuantity;
  }

  if (!isLiveExecution && !areLevelsValidAt({ setup, takeProfit: effectiveTakeProfit, entryPrice: actualEntryPrice, config, logBuffer })) return null;

  let openedId = executionId;
  try {
    await db.insert(tradeExecutions).values({
      ...tradeRowOf({ watcher, setup, takeProfit: effectiveTakeProfit, setupId, config, entryPrice: actualEntryPrice, quantity: actualQuantity }),
      id: executionId,
      status: 'open',
      entryOrderId,
      entryFee: actualEntryFee?.toString(),
      stopLossOrderId,
      takeProfitOrderId,
      stopLossAlgoId,
      takeProfitAlgoId,
      stopLossIsAlgo,
      takeProfitIsAlgo,
      orderListId,
      entryOrderType: useLimit ? 'LIMIT' : 'MARKET',
    });
    if (intendedEntryId) await forgetIntendedEntry(intendedEntryId);

    const isPyramid = sameDirectionPositions.length > 0;
    const primaryExecution = isPyramid ? sameDirectionPositions[0]! : null;

    const isMerged = primaryExecution !== null && !useLimit && await handlePyramidMerge({
      watcher, setup, wallet, executionId, actualEntryPrice, actualQuantity, primaryExecution, reachedFiboLevels, logBuffer,
      entryProtection: { stopLossAlgoId, stopLossOrderId, stopLossIsAlgo, takeProfitAlgoId, takeProfitOrderId, takeProfitIsAlgo },
    });
    if (isMerged) {
      openedId = primaryExecution.id;
    } else {
      emitNewPosition(
        watcher, setup, effectiveTakeProfit, executionId, actualEntryPrice, actualQuantity, useLimit, logBuffer
      );
    }
  } catch (dbError) {
    logBuffer.error('✗', 'Failed to insert trade execution', {
      executionId,
      error: serializeError(dbError),
    });
    if (isLiveExecution) reportUnsavedEntry(watcher, actualQuantity, dbError);
    await coolDownFailedEntry({ watcher, setup, executionId, config });
    throw dbError;
  }

  await positionMonitorService.invalidatePriceCache({ symbol: watcher.symbol, marketType: watcher.marketType });
  return openedId;
};

type LinkedProtectionOrders = Pick<
  typeof tradeExecutions.$inferSelect,
  'stopLossAlgoId' | 'stopLossOrderId' | 'stopLossIsAlgo' | 'takeProfitAlgoId' | 'takeProfitOrderId' | 'takeProfitIsAlgo'
>;

const NO_LINKED_PROTECTION_ORDERS: LinkedProtectionOrders = {
  stopLossAlgoId: null,
  stopLossOrderId: null,
  stopLossIsAlgo: false,
  takeProfitAlgoId: null,
  takeProfitOrderId: null,
  takeProfitIsAlgo: false,
};

interface PyramidMergeParams {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  wallet: Wallet;
  executionId: string;
  actualEntryPrice: number;
  actualQuantity: number;
  primaryExecution: typeof tradeExecutions.$inferSelect;
  reachedFiboLevels: FiboLevel[];
  logBuffer: WatcherLogBuffer;
  entryProtection: LinkedProtectionOrders;
}

interface MergedProtection {
  wallet: Wallet;
  symbol: string;
  marketType: MarketType;
  executionId: string;
  entryProtection: LinkedProtectionOrders;
}

const resizeProtectionOfTheMerge = async ({ wallet, symbol, marketType, executionId, entryProtection }: MergedProtection): Promise<void> => {
  const replacesLinkedOrders = marketType === 'FUTURES';

  for (const field of ['stopLoss', 'takeProfit'] as const) {
    const [execution] = await db
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.id, executionId), eq(tradeExecutions.status, 'open')))
      .limit(1);
    const placedWithEntry = linkedOrderOf(replacesLinkedOrders ? entryProtection : NO_LINKED_PROTECTION_ORDERS, field);
    if (!execution) {
      await cancelProtectionOrder({ wallet, symbol, marketType, ...placedWithEntry });
      continue;
    }
    const level = execution[field];
    if (!level) continue;

    const { side, quantity } = execution;
    const linked = linkedOrderOf(replacesLinkedOrders ? execution : NO_LINKED_PROTECTION_ORDERS, field);
    try {
      const replaceOrder = field === 'stopLoss' ? updateStopLossOrder : updateTakeProfitOrder;
      const result = await replaceOrder({ wallet, symbol, side, quantity: parseFloat(quantity), triggerPrice: parseFloat(level), marketType, currentAlgoId: linked.algoId, currentOrderId: linked.orderId, currentTriggerPrice: level, executionId });
      await linkPlacedLegs({ executionId, symbol, legs: [placedLegOf({ wallet, execution, field, result })] });
      await cancelProtectionOrder({ wallet, symbol, marketType, ...placedWithEntry });
    } catch (error) {
      logger.error({ error: serializeError(error), symbol, field }, '[OrderExecutor] Failed to resize the protection after a pyramid merge');
    }
  }
};

const handlePyramidMerge = async ({
  watcher,
  setup,
  wallet,
  executionId,
  actualEntryPrice,
  actualQuantity,
  primaryExecution,
  reachedFiboLevels,
  logBuffer,
  entryProtection,
}: PyramidMergeParams): Promise<boolean> => {
  const oldQty = parseFloat(primaryExecution.quantity);
  const oldPrice = parseFloat(primaryExecution.entryPrice);
  let newTotalQty = oldQty + actualQuantity;
  let newAvgPrice = ((oldQty * oldPrice) + (actualQuantity * actualEntryPrice)) / newTotalQty;

  let pyramidLiqPrice: string | undefined;
  let holdsOnlyTheAdd = false;
  try {
    const rawClient = createBinanceFuturesClient(wallet);
    const exchangePos = await getPosition(rawClient, watcher.symbol);
    if (exchangePos) {
      const exchQty = Math.abs(parseFloat(exchangePos.positionAmt));
      const exchPrice = parseFloat(exchangePos.entryPrice);
      holdsOnlyTheAdd = exchQty > 0 && exchQty <= actualQuantity + QUANTITY_TOLERANCE;
      if (exchQty > 0) {
        newTotalQty = exchQty;
        newAvgPrice = exchPrice;
      }
      const lp = parseFloat(exchangePos.liquidationPrice || '0');
      if (lp > 0) pyramidLiqPrice = lp.toString();
    }
  } catch (_e) {
    logger.warn({ symbol: watcher.symbol }, '[OrderExecutor] Failed to sync position from exchange after pyramid');
  }

  const isMerged = !holdsOnlyTheAdd && await db.transaction(async (tx) => {
    const merged = await tx.update(tradeExecutions).set({
      entryPrice: newAvgPrice.toString(),
      quantity: newTotalQty.toString(),
      liquidationPrice: pyramidLiqPrice ?? primaryExecution.liquidationPrice,
      entryCount: (primaryExecution.entryCount ?? 1) + 1,
      firstEntryQuantity: primaryExecution.firstEntryQuantity ?? primaryExecution.quantity,
      lastEntryPrice: actualEntryPrice.toString(),
      usedFibonacciLevels: storedFiboLevels([...usedFiboLevels(primaryExecution.usedFibonacciLevels), ...reachedFiboLevels]),
      updatedAt: new Date(),
    }).where(and(eq(tradeExecutions.id, primaryExecution.id), eq(tradeExecutions.status, 'open'))).returning({ id: tradeExecutions.id });
    if (merged.length === 0) return false;
    await tx.delete(tradeExecutions).where(eq(tradeExecutions.id, executionId));
    return true;
  });
  if (!isMerged) {
    logBuffer.warn('!', 'The trade to add to closed first: the add stays as its own trade, with its own stop and target', { closedId: primaryExecution.id, executionId });
    return false;
  }

  await withProtectionTurn(primaryExecution.id, () => resizeProtectionOfTheMerge({ wallet, symbol: watcher.symbol, marketType: watcher.marketType ?? 'FUTURES', executionId: primaryExecution.id, entryProtection }));

  logBuffer.addTradeExecution({
    setupType: setup.type,
    direction: setup.direction,
    entryPrice: newAvgPrice.toFixed(6),
    quantity: newTotalQty.toFixed(8),
    stopLoss: primaryExecution.stopLoss ?? undefined,
    takeProfit: primaryExecution.takeProfit ?? undefined,
    orderType: 'MARKET',
    status: 'executed',
  });

  log('✓ Pyramided into existing position', {
    primaryId: primaryExecution.id,
    newAvgPrice: newAvgPrice.toFixed(6),
    newTotalQty: newTotalQty.toFixed(8),
    addedQty: actualQuantity.toFixed(8),
    addedPrice: actualEntryPrice.toFixed(6),
  });

  const wsServicePyramid = getWebSocketService();
  if (wsServicePyramid) {
    wsServicePyramid.emitPositionUpdate(watcher.walletId, {
      ...primaryExecution,
      entryPrice: newAvgPrice.toString(),
      quantity: newTotalQty.toString(),
    });

    const sideLabel = setup.direction === 'LONG' ? 'Long' : 'Short';
    wsServicePyramid.emitTradeNotification(watcher.walletId, {
      type: 'POSITION_OPENED',
      title: `${setup.type} pyramid (${sideLabel})`,
      body: `Added ${actualQuantity.toFixed(4)} ${watcher.symbol} @ ${actualEntryPrice.toFixed(2)} → total ${newTotalQty.toFixed(4)}`,
      urgency: 'normal',
      data: {
        executionId: primaryExecution.id,
        symbol: watcher.symbol,
        side: setup.direction,
        entryPrice: newAvgPrice.toString(),
        exitPrice: '',
        pnl: '',
        pnlPercent: '',
        exitReason: '',
      },
    });
  }
  return true;
};

const emitNewPosition = (
  watcher: ActiveWatcher,
  setup: TradingSetup,
  effectiveTakeProfit: number | undefined,
  executionId: string,
  actualEntryPrice: number,
  actualQuantity: number,
  useLimit: boolean,
  logBuffer: WatcherLogBuffer
): void => {
  logBuffer.addTradeExecution({
    setupType: setup.type,
    direction: setup.direction,
    entryPrice: actualEntryPrice.toFixed(6),
    quantity: actualQuantity.toFixed(8),
    stopLoss: setup.stopLoss?.toFixed(6),
    takeProfit: effectiveTakeProfit?.toFixed(6),
    orderType: useLimit ? 'LIMIT' : 'MARKET',
    status: 'executed',
  });

  const wsServiceOpen = getWebSocketService();
  if (wsServiceOpen) {
    wsServiceOpen.emitPositionUpdate(watcher.walletId, {
      id: executionId,
      symbol: watcher.symbol,
      side: setup.direction,
      status: 'open',
      entryPrice: actualEntryPrice.toString(),
      quantity: actualQuantity.toFixed(8),
      stopLoss: setup.stopLoss?.toString(),
      takeProfit: effectiveTakeProfit?.toString(),
      setupType: setup.type,
      fibonacciProjection: setup.fibonacciProjection,
    });

    const sideLabel = setup.direction === 'LONG' ? 'Long' : 'Short';
    wsServiceOpen.emitTradeNotification(watcher.walletId, {
      type: 'POSITION_OPENED',
      title: `${setup.type} (${sideLabel})`,
      body: `${sideLabel} ${watcher.symbol} @ ${actualEntryPrice.toFixed(2)}`,
      urgency: 'normal',
      data: {
        executionId,
        symbol: watcher.symbol,
        side: setup.direction,
        entryPrice: actualEntryPrice.toString(),
        exitPrice: '',
        pnl: '',
        pnlPercent: '',
        exitReason: '',
      },
    });
  }
};
