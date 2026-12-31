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
import { generateIdSuffix } from '../../../utils/id';
import { toStoredAmount, toStoredPrice } from '../../../utils/stored-decimals';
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
import { NO_PROTECTION_PLACED, type LiveOrderResult } from './live-order-executor';
import type { PaperOrderResult } from './paper-order-executor';
import { priceWithSlippage, SLIPPAGE_PERCENT } from './slippage';
import { storedAsJson, tradeRowOf } from './trade-row';

const SETUP_LIFETIME_HOURS = 24;

interface PlannedTrade {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  wallet: Wallet;
  dynamicSize: { quantity: number; sizePercent: number; reason?: string };
  isLiveExecution: boolean;
}

const storeSetupDetection = async (watcher: ActiveWatcher, setup: TradingSetup): Promise<string> => {
  const setupId = `setup-${Date.now()}-${generateIdSuffix()}`;
  const expiresAt = new Date();
  expiresAt.setHours(expiresAt.getHours() + SETUP_LIFETIME_HOURS);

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
  return setupId;
};

const logPlannedTrade = ({ watcher, setup, wallet, dynamicSize, isLiveExecution }: PlannedTrade): void => {
  const { entryPrice, direction } = setup;
  log('> Final position size', {
    positionValue: (dynamicSize.quantity * entryPrice).toFixed(2),
    entryPrice,
    quantity: toStoredAmount(dynamicSize.quantity),
    walletBalance: parseFloat(wallet.currentBalance ?? '0').toFixed(2),
    sizePercent: dynamicSize.sizePercent.toFixed(2),
  });

  const commissionPercent = getDefaultFee(watcher.marketType, 'TAKER') * 100;
  if (isLiveExecution) {
    log('> Live execution - will use actual fill price from Binance', { setupEntry: entryPrice, commissionPercent, direction });
    return;
  }

  log('> Paper trading - entry price adjusted for simulated slippage', {
    originalEntry: entryPrice,
    expectedEntry: priceWithSlippage(setup),
    slippagePercent: SLIPPAGE_PERCENT,
    commissionPercent,
    direction,
  });
};

const asFilledEntry = (paper: PaperOrderResult | null): LiveOrderResult | null =>
  paper && { ...NO_PROTECTION_PLACED, ...paper, entryOrderId: null, actualEntryFee: null };

interface TradeToOpen {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  effectiveTakeProfit: number | undefined;
  wallet: Wallet;
  config: EffectiveAutoTradingConfig;
  dynamicSize: { quantity: number; sizePercent: number; reason?: string };
  isLiveExecution: boolean;
  logBuffer: WatcherLogBuffer;
  sameDirectionPositions: (typeof tradeExecutions.$inferSelect)[];
  executeLiveOrderFn: (executionId: string, setupId: string) => Promise<LiveOrderResult | null>;
  executePaperOrderFn: (executionId: string, setupId: string) => Promise<PaperOrderResult | null>;
  reachedFiboLevels?: FiboLevel[];
}

export const createAndExecuteTrade = async ({
  watcher,
  setup,
  effectiveTakeProfit,
  wallet,
  config,
  dynamicSize,
  isLiveExecution,
  logBuffer,
  sameDirectionPositions,
  executeLiveOrderFn,
  executePaperOrderFn,
  reachedFiboLevels = [],
}: TradeToOpen): Promise<string | null> => {
  const setupId = await storeSetupDetection(watcher, setup);
  const executionId = `exec-${Date.now()}-${generateIdSuffix()}`;
  logPlannedTrade({ watcher, setup, wallet, dynamicSize, isLiveExecution });

  const filled = isLiveExecution
    ? await executeLiveOrderFn(executionId, setupId)
    : asFilledEntry(await executePaperOrderFn(executionId, setupId));
  if (!filled) return null;

  const { actualEntryPrice, actualQuantity, actualEntryFee, intendedEntryId, ...linkedOrders } = filled;
  if (!isLiveExecution && !areLevelsValidAt({ setup, takeProfit: effectiveTakeProfit, entryPrice: actualEntryPrice, config, logBuffer })) return null;

  let openedId = executionId;
  try {
    await db.insert(tradeExecutions).values({
      ...tradeRowOf({ watcher, setup, takeProfit: effectiveTakeProfit, setupId, config, entryPrice: actualEntryPrice, quantity: actualQuantity }),
      id: executionId,
      status: 'open',
      entryFee: actualEntryFee?.toString(),
      ...linkedOrders,
    });
    if (intendedEntryId) await forgetIntendedEntry(intendedEntryId);

    const [primaryExecution] = sameDirectionPositions;
    const isMerged = primaryExecution !== undefined && await handlePyramidMerge({
      watcher, setup, wallet, executionId, actualEntryPrice, actualQuantity, primaryExecution, reachedFiboLevels, logBuffer,
      entryProtection: linkedOrders,
    });
    if (isMerged) openedId = primaryExecution.id;
    else emitNewPosition({ watcher, setup, effectiveTakeProfit, executionId, actualEntryPrice, actualQuantity, logBuffer });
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

interface MergedSize {
  quantity: number;
  entryPrice: number;
  liquidationPrice?: string;
  holdsOnlyTheAdd: boolean;
}

const readMergedSize = async ({ watcher: { symbol }, wallet, primaryExecution, actualEntryPrice, actualQuantity }: PyramidMergeParams): Promise<MergedSize> => {
  const oldQuantity = parseFloat(primaryExecution.quantity);
  const quantity = oldQuantity + actualQuantity;
  const entryPrice = ((oldQuantity * parseFloat(primaryExecution.entryPrice)) + (actualQuantity * actualEntryPrice)) / quantity;
  const summed: MergedSize = { quantity, entryPrice, holdsOnlyTheAdd: false };

  try {
    const position = await getPosition(createBinanceFuturesClient(wallet), symbol);
    if (!position) return summed;

    const heldQuantity = Math.abs(parseFloat(position.positionAmt));
    const liquidationPrice = parseFloat(position.liquidationPrice || '0');
    return {
      ...(heldQuantity > 0 ? { quantity: heldQuantity, entryPrice: parseFloat(position.entryPrice) } : summed),
      ...(liquidationPrice > 0 ? { liquidationPrice: liquidationPrice.toString() } : {}),
      holdsOnlyTheAdd: heldQuantity > 0 && heldQuantity <= actualQuantity + QUANTITY_TOLERANCE,
    };
  } catch (error) {
    logger.warn({ symbol, error: serializeError(error) }, '[OrderExecutor] Failed to sync position from exchange after pyramid');
    return summed;
  }
};

const mergeIntoPrimary = ({ primaryExecution, executionId, actualEntryPrice, reachedFiboLevels }: PyramidMergeParams, size: MergedSize): Promise<boolean> =>
  db.transaction(async (tx) => {
    const merged = await tx.update(tradeExecutions).set({
      entryPrice: size.entryPrice.toString(),
      quantity: size.quantity.toString(),
      liquidationPrice: size.liquidationPrice ?? primaryExecution.liquidationPrice,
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

const announceMerge = ({ watcher, setup, primaryExecution, actualEntryPrice, actualQuantity, logBuffer }: PyramidMergeParams, size: MergedSize): void => {
  const { quantity, entryPrice } = size;
  logBuffer.addTradeExecution({
    setupType: setup.type,
    direction: setup.direction,
    entryPrice: toStoredPrice(entryPrice),
    quantity: toStoredAmount(quantity),
    stopLoss: primaryExecution.stopLoss ?? undefined,
    takeProfit: primaryExecution.takeProfit ?? undefined,
    orderType: 'MARKET',
    status: 'executed',
  });

  log('✓ Pyramided into existing position', {
    primaryId: primaryExecution.id,
    newAvgPrice: toStoredPrice(entryPrice),
    newTotalQty: toStoredAmount(quantity),
    addedQty: toStoredAmount(actualQuantity),
    addedPrice: toStoredPrice(actualEntryPrice),
  });

  getWebSocketService()?.emitPositionUpdate(watcher.walletId, {
    ...primaryExecution,
    entryPrice: entryPrice.toString(),
    quantity: quantity.toString(),
  });
  notifyOpened(watcher, setup, {
    title: `${setup.type} pyramid (${sideLabelOf(setup)})`,
    body: `Added ${actualQuantity.toFixed(4)} ${watcher.symbol} @ ${actualEntryPrice.toFixed(2)} → total ${quantity.toFixed(4)}`,
    executionId: primaryExecution.id,
    entryPrice,
  });
};

const handlePyramidMerge = async (merge: PyramidMergeParams): Promise<boolean> => {
  const { watcher, wallet, executionId, primaryExecution, logBuffer, entryProtection } = merge;
  const size = await readMergedSize(merge);
  const isMerged = !size.holdsOnlyTheAdd && await mergeIntoPrimary(merge, size);
  if (!isMerged) {
    logBuffer.warn('!', 'The trade to add to closed first: the add stays as its own trade, with its own stop and target', { closedId: primaryExecution.id, executionId });
    return false;
  }

  await withProtectionTurn(primaryExecution.id, () =>
    resizeProtectionOfTheMerge({ wallet, symbol: watcher.symbol, marketType: watcher.marketType, executionId: primaryExecution.id, entryProtection }));
  announceMerge(merge, size);
  return true;
};

const sideLabelOf = ({ direction }: TradingSetup): string => (direction === 'LONG' ? 'Long' : 'Short');

const notifyOpened = ({ walletId, symbol }: ActiveWatcher, { direction }: TradingSetup, { title, body, executionId, entryPrice }: {
  title: string;
  body: string;
  executionId: string;
  entryPrice: number;
}): void => {
  getWebSocketService()?.emitTradeNotification(walletId, {
    type: 'POSITION_OPENED',
    title,
    body,
    urgency: 'normal',
    data: {
      executionId,
      symbol,
      side: direction,
      entryPrice: entryPrice.toString(),
      exitPrice: '',
      pnl: '',
      pnlPercent: '',
      exitReason: '',
    },
  });
};

interface NewPosition {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  effectiveTakeProfit: number | undefined;
  executionId: string;
  actualEntryPrice: number;
  actualQuantity: number;
  logBuffer: WatcherLogBuffer;
}

const emitNewPosition = ({ watcher, setup, effectiveTakeProfit, executionId, actualEntryPrice, actualQuantity, logBuffer }: NewPosition): void => {
  const { type: setupType, direction, stopLoss, fibonacciProjection } = setup;
  const { walletId, symbol } = watcher;
  const quantity = toStoredAmount(actualQuantity);
  logBuffer.addTradeExecution({
    setupType,
    direction,
    entryPrice: toStoredPrice(actualEntryPrice),
    quantity,
    stopLoss: stopLoss === undefined ? undefined : toStoredPrice(stopLoss),
    takeProfit: effectiveTakeProfit === undefined ? undefined : toStoredPrice(effectiveTakeProfit),
    orderType: 'MARKET',
    status: 'executed',
  });

  getWebSocketService()?.emitPositionUpdate(walletId, {
    id: executionId,
    symbol,
    side: direction,
    status: 'open',
    entryPrice: actualEntryPrice.toString(),
    quantity,
    stopLoss: stopLoss?.toString(),
    takeProfit: effectiveTakeProfit?.toString(),
    setupType,
    fibonacciProjection: storedAsJson(fibonacciProjection),
  });

  const sideLabel = sideLabelOf(setup);
  notifyOpened(watcher, setup, {
    title: `${setupType} (${sideLabel})`,
    body: `${sideLabel} ${symbol} @ ${actualEntryPrice.toFixed(2)}`,
    executionId,
    entryPrice: actualEntryPrice,
  });
};
