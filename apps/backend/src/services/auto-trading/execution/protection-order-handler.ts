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
import { withRetrySafe } from '../../binance/retry';
import { autoTradingService } from '../auto-trading';
import { logger } from '../../../logging/logger';
import { ocoOrderService } from '../../protection/oco-orders';
import { cancelProtectionOrder } from '../../protection/protection-orders';
import { getWebSocketService } from '../../websocket';
import type { ActiveWatcher } from '../types';
import { log } from '../utils';

export interface ProtectionOrderResult {
  stopLossOrderId: string | null;
  takeProfitOrderId: string | null;
  stopLossAlgoId: string | null;
  takeProfitAlgoId: string | null;
  stopLossIsAlgo: boolean;
  takeProfitIsAlgo: boolean;
  stopLossRefusal: string | null;
  orderListId: string | null;
}

export interface SingleStopLossResult {
  stopLossOrderId: string | null;
  stopLossAlgoId: string | null;
  stopLossIsAlgo: boolean;
  stopLossRefusal: string | null;
}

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

export class ProtectionOrderHandler {
  async placeProtectionOrders(
    watcher: ActiveWatcher,
    setup: TradingSetup,
    effectiveTakeProfit: number,
    wallet: Wallet,
    actualQuantity: number
  ): Promise<ProtectionOrderResult> {
    let stopLossOrderId: string | null = null;
    let takeProfitOrderId: string | null = null;
    let stopLossAlgoId: string | null = null;
    let takeProfitAlgoId: string | null = null;
    let stopLossIsAlgo = false;
    let stopLossRefusal: string | null = null;
    let takeProfitIsAlgo = false;
    let orderListId: string | null = null;

    const useSeparateOrders = watcher.marketType === 'FUTURES';

    if (useSeparateOrders) {
      log('> FUTURES market - using separate SL/TP orders (OCO not supported)', {
        symbol: watcher.symbol,
        marketType: watcher.marketType,
        stopLoss: setup.stopLoss,
        takeProfit: effectiveTakeProfit,
      });

      const [slRetryResult, tpRetryResult] = await Promise.all([
        withRetrySafe(
          () => autoTradingService.createStopLossOrder(
            wallet,
            watcher.symbol,
            actualQuantity,
            setup.stopLoss!,
            setup.direction,
            watcher.marketType
          ),
          { maxRetries: PROTECTION_ORDER_RETRY.MAX_ATTEMPTS, initialDelayMs: PROTECTION_ORDER_RETRY.INITIAL_DELAY_MS }
        ),
        withRetrySafe(
          () => autoTradingService.createTakeProfitOrder(
            wallet,
            watcher.symbol,
            actualQuantity,
            effectiveTakeProfit,
            setup.direction,
            watcher.marketType
          ),
          { maxRetries: PROTECTION_ORDER_RETRY.MAX_ATTEMPTS, initialDelayMs: PROTECTION_ORDER_RETRY.INITIAL_DELAY_MS }
        ),
      ]);

      if (slRetryResult.success) {
        const slResult = slRetryResult.result;
        stopLossIsAlgo = slResult.isAlgoOrder;
        if (slResult.isAlgoOrder) {
          stopLossAlgoId = slResult.algoId;
        } else {
          stopLossOrderId = slResult.orderId;
        }
        log('✓ FUTURES stop loss order placed', {
          stopLossOrderId,
          stopLossAlgoId,
          stopLoss: setup.stopLoss,
          isAlgoOrder: slResult.isAlgoOrder,
        });
      } else {
        log('✗ FUTURES: Failed to place stop loss order after retries', {
          error: serializeError(slRetryResult.lastError),
        });
        stopLossRefusal = refusalReason(slRetryResult.lastError);
      }

      if (tpRetryResult.success) {
        const tpResult = tpRetryResult.result;
        takeProfitIsAlgo = tpResult.isAlgoOrder;
        if (tpResult.isAlgoOrder) {
          takeProfitAlgoId = tpResult.algoId;
        } else {
          takeProfitOrderId = tpResult.orderId;
        }
        log('> FUTURES take profit order placed', {
          takeProfitOrderId,
          takeProfitAlgoId,
          takeProfit: effectiveTakeProfit,
          isAlgoOrder: tpResult.isAlgoOrder,
        });
      } else {
        log('✗ FUTURES: Failed to place take profit order after retries', {
          error: serializeError(tpRetryResult.lastError),
        });
      }

      const hasSL = stopLossOrderId !== null || stopLossAlgoId !== null;
      const hasTP = takeProfitOrderId !== null || takeProfitAlgoId !== null;

      if (!hasSL || !hasTP) {
        log('! CRITICAL: Incomplete protection orders', { symbol: watcher.symbol, hasSL, hasTP, stopLossAlgoId, takeProfitAlgoId });
      }
      if (hasSL && !tpRetryResult.success) {
        this.emitTargetNotPlacedAlert(watcher, setup.direction, refusalReason(tpRetryResult.lastError));
      }
    } else {
      try {
        const ocoResult = await ocoOrderService.createExitOCO(
          wallet,
          watcher.symbol,
          actualQuantity,
          setup.stopLoss!,
          effectiveTakeProfit,
          setup.direction
        );

        if (ocoResult) {
          orderListId = ocoResult.orderListId;
          stopLossOrderId = ocoResult.stopLossOrderId;
          takeProfitOrderId = ocoResult.takeProfitOrderId;
          log('✓ OCO exit orders placed', {
            orderListId,
            stopLossOrderId,
            takeProfitOrderId,
            stopLoss: setup.stopLoss,
            takeProfit: effectiveTakeProfit,
          });
        } else {
          log('! OCO placement returned null, falling back to separate orders');
        }

        if (!orderListId) {
          const fallbackResult = await this.placeFallbackProtectionOrders(
            wallet,
            watcher,
            setup,
            effectiveTakeProfit,
            actualQuantity
          );

          stopLossOrderId = fallbackResult.stopLossOrderId;
          takeProfitOrderId = fallbackResult.takeProfitOrderId;
          stopLossAlgoId = fallbackResult.stopLossAlgoId;
          takeProfitAlgoId = fallbackResult.takeProfitAlgoId;
          stopLossIsAlgo = fallbackResult.stopLossIsAlgo;
          takeProfitIsAlgo = fallbackResult.takeProfitIsAlgo;
          stopLossRefusal = fallbackResult.stopLossRefusal;
        }
      } catch (ocoError) {
        log('! Failed to place OCO exit orders, falling back to separate orders', {
          error: serializeError(ocoError),
        });

        const fallbackResult = await this.placeFallbackProtectionOrders(
          wallet,
          watcher,
          setup,
          effectiveTakeProfit,
          actualQuantity
        );

        stopLossOrderId = fallbackResult.stopLossOrderId;
        takeProfitOrderId = fallbackResult.takeProfitOrderId;
        stopLossAlgoId = fallbackResult.stopLossAlgoId;
        takeProfitAlgoId = fallbackResult.takeProfitAlgoId;
        stopLossIsAlgo = fallbackResult.stopLossIsAlgo;
        takeProfitIsAlgo = fallbackResult.takeProfitIsAlgo;
        stopLossRefusal = fallbackResult.stopLossRefusal;
      }
    }

    return {
      stopLossOrderId,
      takeProfitOrderId,
      stopLossAlgoId,
      takeProfitAlgoId,
      stopLossIsAlgo,
      takeProfitIsAlgo,
      stopLossRefusal,
      orderListId,
    };
  }

  async placeFallbackProtectionOrders(
    wallet: Wallet,
    watcher: ActiveWatcher,
    setup: TradingSetup,
    effectiveTakeProfit: number,
    actualQuantity: number
  ): Promise<Omit<ProtectionOrderResult, 'orderListId'>> {
    let stopLossOrderId: string | null = null;
    let takeProfitOrderId: string | null = null;
    let stopLossAlgoId: string | null = null;
    let takeProfitAlgoId: string | null = null;
    let stopLossIsAlgo = false;
    let stopLossRefusal: string | null = null;
    let takeProfitIsAlgo = false;

    const [slFallbackResult, tpFallbackResult] = await Promise.all([
      withRetrySafe(
        () => autoTradingService.createStopLossOrder(
          wallet,
          watcher.symbol,
          actualQuantity,
          setup.stopLoss!,
          setup.direction,
          watcher.marketType
        ),
        { maxRetries: PROTECTION_ORDER_RETRY.MAX_ATTEMPTS, initialDelayMs: PROTECTION_ORDER_RETRY.INITIAL_DELAY_MS }
      ),
      withRetrySafe(
        () => autoTradingService.createTakeProfitOrder(
          wallet,
          watcher.symbol,
          actualQuantity,
          effectiveTakeProfit,
          setup.direction,
          watcher.marketType
        ),
        { maxRetries: PROTECTION_ORDER_RETRY.MAX_ATTEMPTS, initialDelayMs: PROTECTION_ORDER_RETRY.INITIAL_DELAY_MS }
      ),
    ]);

    if (slFallbackResult.success) {
      const slResult = slFallbackResult.result;
      stopLossIsAlgo = slResult.isAlgoOrder;
      if (slResult.isAlgoOrder) {
        stopLossAlgoId = slResult.algoId;
      } else {
        stopLossOrderId = slResult.orderId;
      }
      log('✓ Stop loss order placed (fallback)', { stopLossOrderId, stopLossAlgoId, isAlgoOrder: slResult.isAlgoOrder });
    } else {
      log('! Failed to place stop loss order (fallback) after retries', {
        error: serializeError(slFallbackResult.lastError),
      });
      stopLossRefusal = refusalReason(slFallbackResult.lastError);
    }

    if (tpFallbackResult.success) {
      const tpResult = tpFallbackResult.result;
      takeProfitIsAlgo = tpResult.isAlgoOrder;
      if (tpResult.isAlgoOrder) {
        takeProfitAlgoId = tpResult.algoId;
      } else {
        takeProfitOrderId = tpResult.orderId;
      }
      log('> Take profit order placed (fallback)', { takeProfitOrderId, takeProfitAlgoId, isAlgoOrder: tpResult.isAlgoOrder });
    } else {
      log('! Failed to place take profit order (fallback) after retries', {
        error: serializeError(tpFallbackResult.lastError),
      });
    }

    return {
      stopLossOrderId,
      takeProfitOrderId,
      stopLossAlgoId,
      takeProfitAlgoId,
      stopLossIsAlgo,
      takeProfitIsAlgo,
      stopLossRefusal,
    };
  }

  async placeSingleStopLoss(
    wallet: Wallet,
    watcher: ActiveWatcher,
    setup: TradingSetup,
    actualQuantity: number
  ): Promise<SingleStopLossResult> {
    let stopLossOrderId: string | null = null;
    let stopLossAlgoId: string | null = null;
    let stopLossIsAlgo = false;
    let stopLossRefusal: string | null = null;

    const slOnlyResult = await withRetrySafe(
      () => autoTradingService.createStopLossOrder(
        wallet,
        watcher.symbol,
        actualQuantity,
        setup.stopLoss!,
        setup.direction,
        watcher.marketType
      ),
      { maxRetries: PROTECTION_ORDER_RETRY.MAX_ATTEMPTS, initialDelayMs: PROTECTION_ORDER_RETRY.INITIAL_DELAY_MS }
    );

    if (slOnlyResult.success) {
      const slResult = slOnlyResult.result;
      stopLossIsAlgo = slResult.isAlgoOrder;
      if (slResult.isAlgoOrder) {
        stopLossAlgoId = slResult.algoId;
      } else {
        stopLossOrderId = slResult.orderId;
      }
      log('✓ Stop loss order placed (no TP)', { stopLossOrderId, stopLossAlgoId, stopLoss: setup.stopLoss, isAlgoOrder: slResult.isAlgoOrder });
    } else {
      log('! Failed to place stop loss order after retries', {
        error: serializeError(slOnlyResult.lastError),
      });
      stopLossRefusal = refusalReason(slOnlyResult.lastError);
    }

    return { stopLossOrderId, stopLossAlgoId, stopLossIsAlgo, stopLossRefusal };
  }

  async handleFailedProtection({
    watcher,
    setup,
    effectiveTakeProfit,
    wallet,
    actualEntryPrice,
    actualQuantity,
    executionId,
    setupId,
    entryOrderId,
    stopLossRefusal,
    placedTarget,
  }: FailedProtection): Promise<{ shouldReturn: boolean }> {
    log('! CRITICAL: SL creation failed - attempting to close entry position', {
      executionId,
      symbol: watcher.symbol,
      side: setup.direction,
      entryPrice: actualEntryPrice,
      quantity: actualQuantity,
      marketType: watcher.marketType,
    });

    const refusal = { symbol: watcher.symbol, side: setup.direction, reason: stopLossRefusal ?? serializeError(null) };

    try {
      const closeSide = setup.direction === 'LONG' ? 'SELL' : 'BUY';
      const closeResult = await autoTradingService.closePosition(
        wallet,
        watcher.symbol,
        actualQuantity,
        closeSide,
        watcher.marketType
      );

      if (closeResult) {
        log('✓ Compensation successful - position closed', {
          closeOrderId: closeResult.orderId,
          avgPrice: closeResult.avgPrice,
          entryPrice: actualEntryPrice,
        });
        await this.cancelTargetOfClosedEntry({ wallet, watcher, placedTarget });

        const wsServiceCompensation = getWebSocketService();
        wsServiceCompensation?.emitRiskAlert(watcher.walletId, {
          type: RISK_ALERT_TYPES.ORDER_REJECTED,
          level: RISK_ALERT_LEVELS.WARNING,
          symbol: watcher.symbol,
          message: `Position ${watcher.symbol} was closed due to failed SL creation. Entry: ${actualEntryPrice}, Exit: ${closeResult.avgPrice}`,
          translation: closeResult.avgPrice > 0
            ? { key: 'entryClosedWithoutStop', params: { ...refusal, exitPrice: String(closeResult.avgPrice) } }
            : { key: 'entryClosedWithoutStopNoPrice', params: refusal },
          data: {
            reason: 'sl_creation_failed_compensation',
            side: setup.direction,
            entryPrice: actualEntryPrice.toString(),
            exitPrice: closeResult.avgPrice.toString(),
          },
          timestamp: Date.now(),
        });

        const result = closeResult.avgPrice > 0
          ? calculatePnl({ entryPrice: actualEntryPrice, exitPrice: closeResult.avgPrice, quantity: actualQuantity, side: setup.direction, marketType: watcher.marketType ?? 'FUTURES' })
          : null;

        try {
          await db.insert(tradeExecutions).values({
            id: executionId,
            userId: watcher.userId,
            walletId: watcher.walletId,
            setupId,
            setupType: setup.type,
            symbol: watcher.symbol,
            side: setup.direction,
            entryPrice: actualEntryPrice.toString(),
            quantity: actualQuantity.toFixed(8),
            stopLoss: setup.stopLoss?.toString(),
            takeProfit: effectiveTakeProfit?.toString(),
            openedAt: new Date(),
            closedAt: new Date(),
            status: 'cancelled',
            exitReason: EXIT_REASON.SL_CREATION_FAILED,
            exitPrice: closeResult.avgPrice.toString(),
            pnl: result?.netPnl.toFixed(8),
            fees: result?.totalFees.toFixed(8),
            marketType: watcher.marketType,
            entryInterval: watcher.interval,
            entryOrderId,
          });
        } catch (writeError) {
          logger.error(
            { walletId: watcher.walletId, symbol: watcher.symbol, executionId, entryOrderId, error: serializeError(writeError) },
            '[ProtectionOrderHandler] Entry closed on the exchange was not stored',
          );
        }

        return { shouldReturn: true };
      }
    } catch (closeError) {
      log('✗ CRITICAL: Failed to close unprotected position', {
        error: serializeError(closeError),
      });
    }

    const wsServiceAlert = getWebSocketService();
    wsServiceAlert?.emitRiskAlert(watcher.walletId, {
      type: RISK_ALERT_TYPES.UNPROTECTED_POSITION,
      level: RISK_ALERT_LEVELS.CRITICAL,
      symbol: watcher.symbol,
      message: `CRITICAL: Position ${watcher.symbol} ${setup.direction} is UNPROTECTED. SL creation failed and compensation failed. MANUAL INTERVENTION REQUIRED!`,
      positionId: executionId,
      translation: { key: 'positionUnprotected', params: refusal },
      data: {
        reason: 'sl_creation_failed_compensation_failed',
        side: setup.direction,
        quantity: actualQuantity.toString(),
        entryPrice: actualEntryPrice.toString(),
        marketType: watcher.marketType,
        executionId,
      },
      timestamp: Date.now(),
    });

    return { shouldReturn: false };
  }

  private async cancelTargetOfClosedEntry({ wallet, watcher, placedTarget }: Pick<FailedProtection, 'wallet' | 'watcher' | 'placedTarget'>): Promise<void> {
    if (!placedTarget?.algoId && !placedTarget?.orderId) return;
    const target = { wallet, symbol: watcher.symbol, marketType: watcher.marketType, ...placedTarget };
    const { success } = await withRetrySafe(
      async () => {
        if (!(await cancelProtectionOrder(target))) throw new Error('The take profit was not cancelled');
      },
      { maxRetries: PROTECTION_ORDER_RETRY.MAX_ATTEMPTS, initialDelayMs: PROTECTION_ORDER_RETRY.INITIAL_DELAY_MS }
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
