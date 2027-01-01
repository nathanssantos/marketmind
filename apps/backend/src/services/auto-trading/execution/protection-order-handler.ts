import type { TradingSetup } from '@marketmind/types';
import { calculatePnl } from '@marketmind/utils';
import {
  EXIT_REASON,
  PROTECTION_ORDER_RETRY,
  RISK_ALERT_LEVELS,
  RISK_ALERT_TYPES,
} from '../../../constants';
import { db } from '../../../db';
import { tradeExecutions, type Wallet } from '../../../db/schema';
import { serializeError } from '../../../utils/errors';
import { toStoredAmount } from '../../../utils/stored-decimals';
import { withRetrySafe } from '../../binance/retry';
import { autoTradingService, type OrderResult } from '../auto-trading';
import { logger } from '../../../logging/logger';
import { ocoOrderService } from '../../protection/oco-orders';
import { cancelProtectionOrder } from '../../protection/protection-orders';
import { getWebSocketService } from '../../websocket';
import type { ActiveWatcher } from '../types';
import { log } from '../utils';

export interface SingleStopLossResult {
  stopLossOrderId: string | null;
  stopLossAlgoId: string | null;
  stopLossIsAlgo: boolean;
  stopLossRefusal: string | null;
}

interface FallbackProtectionResult extends SingleStopLossResult {
  takeProfitOrderId: string | null;
  takeProfitAlgoId: string | null;
  takeProfitIsAlgo: boolean;
}

export interface ProtectionOrderResult extends FallbackProtectionResult {
  orderListId: string | null;
}

export type SetupWithStop = TradingSetup & { stopLoss: number };

const RETRY_LIMITS = { maxRetries: PROTECTION_ORDER_RETRY.MAX_ATTEMPTS, initialDelayMs: PROTECTION_ORDER_RETRY.INITIAL_DELAY_MS };

const refusalReason = (error: Error): string => serializeError(error.cause ?? error);

export interface FailedProtection {
  watcher: ActiveWatcher;
  setup: TradingSetup;
  effectiveTakeProfit: number | undefined;
  wallet: Wallet;
  actualEntryPrice: number;
  actualQuantity: number;
  executionId: string;
  setupId: string;
  entryOrderId: string;
  stopLossRefusal: string | null;
  placedTarget?: { algoId: string | null; orderId: string | null };
}

interface EntryToProtect {
  wallet: Wallet;
  watcher: ActiveWatcher;
  setup: SetupWithStop;
  takeProfit: number;
  quantity: number;
}

interface LegLogs {
  placed: string;
  refused: string;
  details?: Record<string, unknown>;
}

type PlacementOutcome = Awaited<ReturnType<typeof withRetrySafe<OrderResult>>>;

const sendStop = ({ wallet, watcher, setup, quantity }: Omit<EntryToProtect, 'takeProfit'>): Promise<PlacementOutcome> =>
  withRetrySafe(
    () => autoTradingService.createStopLossOrder({
      wallet,
      symbol: watcher.symbol,
      quantity,
      stopLoss: setup.stopLoss,
      side: setup.direction,
      marketType: watcher.marketType,
    }),
    RETRY_LIMITS
  );

const sendTarget = ({ wallet, watcher, setup, takeProfit, quantity }: EntryToProtect): Promise<PlacementOutcome> =>
  withRetrySafe(
    () => autoTradingService.createTakeProfitOrder({
      wallet,
      symbol: watcher.symbol,
      quantity,
      takeProfit,
      side: setup.direction,
      marketType: watcher.marketType,
    }),
    RETRY_LIMITS
  );

const readPlacedOrder = (outcome: PlacementOutcome, { placed, refused, details }: LegLogs) => {
  if (!outcome.success) {
    log(refused, { error: serializeError(outcome.lastError) });
    return { orderId: null, algoId: null, isAlgo: false, refusal: refusalReason(outcome.lastError) };
  }

  const order = outcome.result;
  const orderId = order.isAlgoOrder ? null : order.orderId;
  const algoId = order.isAlgoOrder ? order.algoId : null;
  log(placed, { orderId, algoId, ...details, isAlgoOrder: order.isAlgoOrder });
  return { orderId, algoId, isAlgo: order.isAlgoOrder, refusal: null };
};

const readPlacedStop = (outcome: PlacementOutcome, logs: LegLogs): SingleStopLossResult => {
  const { orderId, algoId, isAlgo, refusal } = readPlacedOrder(outcome, logs);
  return { stopLossOrderId: orderId, stopLossAlgoId: algoId, stopLossIsAlgo: isAlgo, stopLossRefusal: refusal };
};

const placeBothLegs = async (entry: EntryToProtect, logs: { stop: LegLogs; target: LegLogs }): Promise<FallbackProtectionResult & { takeProfitRefusal: string | null }> => {
  const [stopOutcome, targetOutcome] = await Promise.all([sendStop(entry), sendTarget(entry)]);
  const stop = readPlacedStop(stopOutcome, logs.stop);
  const target = readPlacedOrder(targetOutcome, logs.target);
  return { ...stop, takeProfitOrderId: target.orderId, takeProfitAlgoId: target.algoId, takeProfitIsAlgo: target.isAlgo, takeProfitRefusal: target.refusal };
};

const placeExitOco = async ({ wallet, watcher, setup, takeProfit, quantity }: EntryToProtect) => {
  try {
    const placed = await ocoOrderService.createExitOCO({
      wallet,
      symbol: watcher.symbol,
      quantity,
      stopLoss: setup.stopLoss,
      takeProfit,
      side: setup.direction,
    });
    if (!placed) {
      log('! OCO placement returned null, falling back to separate orders');
      return null;
    }

    const { orderListId, stopLossOrderId, takeProfitOrderId } = placed;
    log('✓ OCO exit orders placed', { orderListId, stopLossOrderId, takeProfitOrderId, stopLoss: setup.stopLoss, takeProfit });
    return orderListId ? { orderListId, stopLossOrderId, takeProfitOrderId } : null;
  } catch (ocoError) {
    log('! Failed to place OCO exit orders, falling back to separate orders', { error: serializeError(ocoError) });
    return null;
  }
};

const refusalOnTheNotice = ({ watcher, setup, stopLossRefusal }: FailedProtection) =>
  ({ symbol: watcher.symbol, side: setup.direction, reason: stopLossRefusal ?? serializeError(null) });

const emitClosedWithoutStopAlert = (failed: FailedProtection, exitPrice: number): void => {
  const { watcher: { walletId, symbol }, setup, actualEntryPrice } = failed;
  const refusal = refusalOnTheNotice(failed);
  getWebSocketService()?.emitRiskAlert(walletId, {
    type: RISK_ALERT_TYPES.ORDER_REJECTED,
    level: RISK_ALERT_LEVELS.WARNING,
    symbol,
    message: `Position ${symbol} was closed due to failed SL creation. Entry: ${actualEntryPrice}, Exit: ${exitPrice}`,
    translation: exitPrice > 0
      ? { key: 'entryClosedWithoutStop', params: { ...refusal, exitPrice: String(exitPrice) } }
      : { key: 'entryClosedWithoutStopNoPrice', params: refusal },
    data: {
      reason: 'sl_creation_failed_compensation',
      side: setup.direction,
      entryPrice: actualEntryPrice.toString(),
      exitPrice: exitPrice.toString(),
    },
    timestamp: Date.now(),
  });
};

const emitUnprotectedPositionAlert = (failed: FailedProtection): void => {
  const { watcher: { walletId, symbol, marketType }, setup, actualEntryPrice, actualQuantity, executionId } = failed;
  getWebSocketService()?.emitRiskAlert(walletId, {
    type: RISK_ALERT_TYPES.UNPROTECTED_POSITION,
    level: RISK_ALERT_LEVELS.CRITICAL,
    symbol,
    message: `CRITICAL: Position ${symbol} ${setup.direction} is UNPROTECTED. SL creation failed and compensation failed. MANUAL INTERVENTION REQUIRED!`,
    positionId: executionId,
    translation: { key: 'positionUnprotected', params: refusalOnTheNotice(failed) },
    data: {
      reason: 'sl_creation_failed_compensation_failed',
      side: setup.direction,
      quantity: actualQuantity.toString(),
      entryPrice: actualEntryPrice.toString(),
      marketType,
      executionId,
    },
    timestamp: Date.now(),
  });
};

const storeEntryClosedWithoutStop = async (failed: FailedProtection, exitPrice: number): Promise<void> => {
  const { watcher, setup, effectiveTakeProfit, actualEntryPrice, actualQuantity, executionId, setupId, entryOrderId } = failed;
  const { userId, walletId, symbol, marketType, interval } = watcher;
  const result = exitPrice > 0
    ? calculatePnl({ entryPrice: actualEntryPrice, exitPrice, quantity: actualQuantity, side: setup.direction, marketType })
    : null;

  try {
    await db.insert(tradeExecutions).values({
      id: executionId,
      userId,
      walletId,
      setupId,
      setupType: setup.type,
      symbol,
      side: setup.direction,
      entryPrice: actualEntryPrice.toString(),
      quantity: toStoredAmount(actualQuantity),
      stopLoss: setup.stopLoss?.toString(),
      takeProfit: effectiveTakeProfit?.toString(),
      openedAt: new Date(),
      closedAt: new Date(),
      status: 'cancelled',
      exitReason: EXIT_REASON.SL_CREATION_FAILED,
      exitPrice: exitPrice.toString(),
      pnl: result ? toStoredAmount(result.netPnl) : undefined,
      fees: result ? toStoredAmount(result.totalFees) : undefined,
      marketType,
      entryInterval: interval,
      entryOrderId,
    });
  } catch (writeError) {
    logger.error({ walletId, symbol, executionId, entryOrderId, error: serializeError(writeError) }, '[ProtectionOrderHandler] Entry closed on the exchange was not stored');
  }
};

export class ProtectionOrderHandler {
  async placeProtectionOrders(
    watcher: ActiveWatcher,
    setup: SetupWithStop,
    effectiveTakeProfit: number,
    wallet: Wallet,
    actualQuantity: number
  ): Promise<ProtectionOrderResult> {
    const entry = { wallet, watcher, setup, takeProfit: effectiveTakeProfit, quantity: actualQuantity };
    if (watcher.marketType === 'FUTURES') return this.placeFuturesProtection(entry);

    const oco = await placeExitOco(entry);
    if (oco) return { ...oco, stopLossAlgoId: null, takeProfitAlgoId: null, stopLossIsAlgo: false, takeProfitIsAlgo: false, stopLossRefusal: null };

    return { ...await this.placeFallbackProtectionOrders(wallet, watcher, setup, effectiveTakeProfit, actualQuantity), orderListId: null };
  }

  private async placeFuturesProtection(entry: EntryToProtect): Promise<ProtectionOrderResult> {
    const { watcher, setup, takeProfit } = entry;
    const { symbol, marketType } = watcher;
    log('> FUTURES market - using separate SL/TP orders (OCO not supported)', { symbol, marketType, stopLoss: setup.stopLoss, takeProfit });

    const { takeProfitRefusal, ...placed } = await placeBothLegs(entry, {
      stop: {
        placed: '✓ FUTURES stop loss order placed',
        refused: '✗ FUTURES: Failed to place stop loss order after retries',
        details: { stopLoss: setup.stopLoss },
      },
      target: {
        placed: '> FUTURES take profit order placed',
        refused: '✗ FUTURES: Failed to place take profit order after retries',
        details: { takeProfit },
      },
    });

    const { stopLossOrderId, stopLossAlgoId, takeProfitOrderId, takeProfitAlgoId } = placed;
    const hasSL = stopLossOrderId !== null || stopLossAlgoId !== null;
    const hasTP = takeProfitOrderId !== null || takeProfitAlgoId !== null;
    if (!hasSL || !hasTP) log('! CRITICAL: Incomplete protection orders', { symbol, hasSL, hasTP, stopLossAlgoId, takeProfitAlgoId });
    if (hasSL && takeProfitRefusal !== null) this.emitTargetNotPlacedAlert(watcher, setup.direction, takeProfitRefusal);
    return { ...placed, orderListId: null };
  }

  async placeFallbackProtectionOrders(
    wallet: Wallet,
    watcher: ActiveWatcher,
    setup: SetupWithStop,
    effectiveTakeProfit: number,
    actualQuantity: number
  ): Promise<FallbackProtectionResult> {
    const { takeProfitRefusal: _refusal, ...placed } = await placeBothLegs({ wallet, watcher, setup, takeProfit: effectiveTakeProfit, quantity: actualQuantity }, {
      stop: { placed: '✓ Stop loss order placed (fallback)', refused: '! Failed to place stop loss order (fallback) after retries' },
      target: { placed: '> Take profit order placed (fallback)', refused: '! Failed to place take profit order (fallback) after retries' },
    });
    return placed;
  }

  async placeSingleStopLoss(
    wallet: Wallet,
    watcher: ActiveWatcher,
    setup: SetupWithStop,
    actualQuantity: number
  ): Promise<SingleStopLossResult> {
    return readPlacedStop(await sendStop({ wallet, watcher, setup, quantity: actualQuantity }), {
      placed: '✓ Stop loss order placed (no TP)',
      refused: '! Failed to place stop loss order after retries',
      details: { stopLoss: setup.stopLoss },
    });
  }

  async handleFailedProtection(failed: FailedProtection): Promise<{ shouldReturn: boolean }> {
    const { watcher, setup, wallet, actualEntryPrice, actualQuantity, executionId } = failed;
    log('! CRITICAL: SL creation failed - attempting to close entry position', {
      executionId,
      symbol: watcher.symbol,
      side: setup.direction,
      entryPrice: actualEntryPrice,
      quantity: actualQuantity,
      marketType: watcher.marketType,
    });

    try {
      const closeSide = setup.direction === 'LONG' ? 'SELL' : 'BUY';
      const closeOrder = await autoTradingService.closePosition(wallet, watcher.symbol, actualQuantity, closeSide, watcher.marketType);
      if (closeOrder) {
        log('✓ Compensation successful - position closed', { closeOrderId: closeOrder.orderId, avgPrice: closeOrder.avgPrice, entryPrice: actualEntryPrice });
        await this.cancelTargetOfClosedEntry(failed);
        emitClosedWithoutStopAlert(failed, closeOrder.avgPrice);
        await storeEntryClosedWithoutStop(failed, closeOrder.avgPrice);
        return { shouldReturn: true };
      }
    } catch (closeError) {
      log('✗ CRITICAL: Failed to close unprotected position', { error: serializeError(closeError) });
    }

    emitUnprotectedPositionAlert(failed);
    return { shouldReturn: false };
  }

  private async cancelTargetOfClosedEntry({ wallet, watcher, placedTarget }: Pick<FailedProtection, 'wallet' | 'watcher' | 'placedTarget'>): Promise<void> {
    if (!placedTarget?.algoId && !placedTarget?.orderId) return;
    const target = { wallet, symbol: watcher.symbol, marketType: watcher.marketType, ...placedTarget };
    const { success } = await withRetrySafe(
      async () => {
        if (!(await cancelProtectionOrder(target))) throw new Error('The take profit was not cancelled');
      },
      RETRY_LIMITS
    );
    if (!success) logger.error({ symbol: watcher.symbol, ...placedTarget }, '[ProtectionOrderHandler] Take profit of an entry already closed is still on the exchange');
  }

  private emitTargetNotPlacedAlert({ walletId, symbol }: ActiveWatcher, side: TradingSetup['direction'], reason: string): void {
    getWebSocketService()?.emitRiskAlert(walletId, {
      type: RISK_ALERT_TYPES.ORDER_REJECTED,
      level: RISK_ALERT_LEVELS.CRITICAL,
      symbol,
      message: `${symbol} ${side}: the stop loss is set, but the take profit was refused. Reason: ${reason}`,
      translation: { key: 'targetNotPlaced', params: { symbol, side, reason } },
      data: { side, reason },
      timestamp: Date.now(),
    });
  }
}

export const protectionOrderHandler = new ProtectionOrderHandler();
