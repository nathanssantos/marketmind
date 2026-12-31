import type { MarketType } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { AUTO_TRADING_TIMING, PROTECTION_CONFIG } from '../../constants';
import { db } from '../../db';
import type { TradeExecution } from '../../db/schema';
import { tradeExecutions, wallets } from '../../db/schema';
import { serializeError } from '../../utils/errors';
import { BinanceIpBannedError, binanceApiCache } from '../binance/binance-api-cache';
import { isPaperWallet } from '../binance/binance-client';
import { logger } from '../../logging/logger';
import { runTrailingStopPass } from '../trailing-stop/trailing-stop-pass';
import { opportunityCostManagerService } from '../auto-trading/opportunity-cost-manager';
import { checkLiquidationRisk } from './liquidation-checks';
import { checkPendingOrders } from './pending-orders';
import { checkPaperPendingOrders } from '../trading/paper-order-engine';
import { getCurrentPrice, updatePrice, invalidatePriceCache } from './price-service';
import type { MarketPrice, MarketSymbol } from './price-service';
import { executeExit } from './exit-execution';
import type { LiquidationRiskCheck, PositionCheckResult, ProtectionExitReason } from './types';

export type { PositionCheckResult } from './types';

const positionGroupKey = ({ walletId, marketType, symbol, side }: TradeExecution): string =>
  [walletId, marketType, symbol, side].join('-');

interface CrossedLeg {
  reason: ProtectionExitReason;
  triggerPrice: number;
}

const ownCrossedLeg = ({ side, stopLoss, takeProfit }: TradeExecution, currentPrice: number): CrossedLeg | null => {
  const isLong = side === 'LONG';
  const stopPrice = stopLoss ? parseFloat(stopLoss) : null;
  const targetPrice = takeProfit ? parseFloat(takeProfit) : null;
  if (stopPrice && (isLong ? currentPrice <= stopPrice : currentPrice >= stopPrice)) return { reason: 'STOP_LOSS', triggerPrice: stopPrice };
  if (targetPrice && (isLong ? currentPrice >= targetPrice : currentPrice <= targetPrice)) return { reason: 'TAKE_PROFIT', triggerPrice: targetPrice };
  return null;
};

const storedPrices = (prices: (string | null)[]): number[] =>
  prices.filter((price) => price !== null).map((price) => parseFloat(price));

const nearestPrice = (prices: number[], nearest: 'highest' | 'lowest'): number | null => {
  if (prices.length === 0) return null;
  return nearest === 'highest' ? Math.max(...prices) : Math.min(...prices);
};

const hasExchangeOrderFor = (execution: TradeExecution, reason: ProtectionExitReason): boolean =>
  reason === 'STOP_LOSS'
    ? !!(execution.stopLossAlgoId ?? execution.stopLossOrderId)
    : !!(execution.takeProfitAlgoId ?? execution.takeProfitOrderId);

const consolidatedCrossedLeg = (executions: TradeExecution[], isLong: boolean, currentPrice: number): CrossedLeg | null => {
  const stopPrice = nearestPrice(storedPrices(executions.map(({ stopLoss }) => stopLoss)), isLong ? 'highest' : 'lowest');
  const targetPrice = nearestPrice(storedPrices(executions.map(({ takeProfit }) => takeProfit)), isLong ? 'lowest' : 'highest');
  if (stopPrice !== null && (isLong ? currentPrice <= stopPrice : currentPrice >= stopPrice)) return { reason: 'STOP_LOSS', triggerPrice: stopPrice };
  if (targetPrice !== null && (isLong ? currentPrice >= targetPrice : currentPrice <= targetPrice)) return { reason: 'TAKE_PROFIT', triggerPrice: targetPrice };
  return null;
};

export class PositionMonitorService {
  private monitoringTimeout: NodeJS.Timeout | null = null;
  private trailingStopTimeout: NodeJS.Timeout | null = null;
  private opportunityCostTimeout: NodeJS.Timeout | null = null;
  private readonly CHECK_INTERVAL_MS = AUTO_TRADING_TIMING.CHECK_INTERVAL_MS;
  private readonly TRAILING_STOP_INTERVAL_MS = AUTO_TRADING_TIMING.TRAILING_STOP_INTERVAL_MS;
  private readonly OPPORTUNITY_COST_INTERVAL_MS = AUTO_TRADING_TIMING.OPPORTUNITY_COST_INTERVAL_MS;
  private processingGroups = new Set<string>();
  private unprotectedAlerts = new Map<string, number>();
  private paperByWallet = new Map<string, boolean>();

  start(): void {
    if (this.monitoringTimeout) {
      logger.warn('Position monitor already running');
      return;
    }

    logger.trace('Starting position monitor service');

    const scheduleNext = () => {
      this.monitoringTimeout = setTimeout(() => {
        void (async () => {
          try {
            await this.checkAllPositions();
          } catch (error) {
            if (error instanceof BinanceIpBannedError) {
              logger.warn('[PositionMonitor] Skipping check cycle - IP banned');
            } else {
              logger.error({
                error: serializeError(error),
              }, 'Error in position monitoring loop');
            }
          }
          scheduleNext();
        })();
      }, this.CHECK_INTERVAL_MS);
    };

    this.checkAllPositions()
      .catch((error: unknown) => {
        if (error instanceof BinanceIpBannedError) {
          logger.warn('[PositionMonitor] Skipping initial check - IP banned');
        } else {
          logger.error({
            error: serializeError(error),
          }, 'Error in initial position check');
        }
      })
      .finally(() => {
        scheduleNext();
      });

    this.startTrailingStopLoop();
    this.startOpportunityCostLoop();
  }

  stop(): void {
    if (this.monitoringTimeout) {
      clearTimeout(this.monitoringTimeout);
      this.monitoringTimeout = null;
    }
    this.stopTrailingStopLoop();
    this.stopOpportunityCostLoop();
    logger.info('Position monitor service stopped');
  }

  private startTrailingStopLoop(): void {
    const scheduleNext = () => {
      this.trailingStopTimeout = setTimeout(() => {
        void (async () => {
          try {
            if (binanceApiCache.isBanned()) { scheduleNext(); return; }
            const trailingUpdates = await runTrailingStopPass();
            if (trailingUpdates.length > 0) {
              logger.info({ updateCount: trailingUpdates.length }, 'Trailing stops updated');
            }
          } catch (error) {
            if (!(error instanceof BinanceIpBannedError)) {
              logger.error({
                error: serializeError(error),
              }, 'Error updating trailing stops');
            }
          }
          scheduleNext();
        })();
      }, this.TRAILING_STOP_INTERVAL_MS);
    };
    scheduleNext();
  }

  private stopTrailingStopLoop(): void {
    if (this.trailingStopTimeout) {
      clearTimeout(this.trailingStopTimeout);
      this.trailingStopTimeout = null;
    }
  }

  private startOpportunityCostLoop(): void {
    const scheduleNext = () => {
      this.opportunityCostTimeout = setTimeout(() => {
        void (async () => {
          try {
            if (binanceApiCache.isBanned()) { scheduleNext(); return; }
            await opportunityCostManagerService.checkAllPositions();
          } catch (error) {
            logger.error({
              error: serializeError(error),
            }, 'Error checking opportunity cost');
          }
          scheduleNext();
        })();
      }, this.OPPORTUNITY_COST_INTERVAL_MS);
    };
    scheduleNext();
  }

  private stopOpportunityCostLoop(): void {
    if (this.opportunityCostTimeout) {
      clearTimeout(this.opportunityCostTimeout);
      this.opportunityCostTimeout = null;
    }
  }

  async checkAllPositions(): Promise<void> {
    if (binanceApiCache.isBanned()) return;
    await this.checkPendingOrders();
    await checkPaperPendingOrders();

    const openExecutions = await db
      .select()
      .from(tradeExecutions)
      .where(eq(tradeExecutions.status, 'open'));

    if (openExecutions.length === 0) return;

    for (const execution of openExecutions) {
      try {
        await this.checkPosition(execution);
      } catch (error) {
        if (error instanceof BinanceIpBannedError) {
          logger.warn('[PositionMonitor] Skipping position checks - IP banned');
          break;
        }
        logger.error({
          executionId: execution.id,
          symbol: execution.symbol,
          error: serializeError(error),
        }, 'Error checking position SL/TP in polling loop');
      }
    }

    const futuresExecutions = openExecutions.filter(e => e.marketType === 'FUTURES');
    if (futuresExecutions.length > 0) await this.checkLiquidationRiskInTheLoop(futuresExecutions);
  }

  private async checkLiquidationRiskInTheLoop(futuresExecutions: TradeExecution[]): Promise<void> {
    try {
      await this.checkLiquidationRisk(futuresExecutions);
    } catch (error) {
      if (!(error instanceof BinanceIpBannedError)) {
        logger.error({
          error: serializeError(error),
        }, 'Error checking liquidation risk');
      }
    }
  }

  async checkPendingOrders(): Promise<void> {
    return checkPendingOrders();
  }

  async checkPosition(execution: TradeExecution): Promise<PositionCheckResult> {
    const marketType = execution.marketType === 'FUTURES' ? 'FUTURES' : 'SPOT';
    const currentPrice = await this.getCurrentPrice(execution.symbol, marketType);

    const result: PositionCheckResult = {
      executionId: execution.id,
      symbol: execution.symbol,
      action: 'NONE',
      currentPrice,
    };

    const exitReason = execution.exitReason;
    if (exitReason === 'STOP_LOSS' || exitReason === 'TAKE_PROFIT') {
      logger.warn({
        executionId: execution.id,
        symbol: execution.symbol,
        exitReason,
        currentPrice,
      }, '[PositionMonitor] Detected pending exit from algo trigger - forcing close (ORDER_TRADE_UPDATE likely missed)');

      result.action = exitReason;
      await this.executeExit(execution, currentPrice, exitReason);
      return result;
    }

    if (!execution.stopLoss && !execution.takeProfit) {
      this.logUnprotectedPosition(execution);
      return result;
    }

    return this.exitIfALegWasCrossed(execution, result);
  }

  private async exitIfALegWasCrossed(execution: TradeExecution, result: PositionCheckResult): Promise<PositionCheckResult> {
    const crossed = ownCrossedLeg(execution, result.currentPrice);
    if (!crossed) return result;

    result.action = crossed.reason;
    result.triggerPrice = crossed.triggerPrice;
    await this.executeExit(execution, result.currentPrice, crossed.reason);
    return result;
  }

  async executeExit(
    execution: TradeExecution,
    exitPrice: number,
    reason: ProtectionExitReason
  ): Promise<void> {
    return executeExit(execution, exitPrice, reason);
  }

  async getCurrentPrice(symbol: string, marketType: MarketType = 'FUTURES'): Promise<number> {
    return getCurrentPrice(symbol, marketType);
  }

  async updatePrice(marketPrice: MarketPrice): Promise<void> {
    return updatePrice(marketPrice);
  }

  async invalidatePriceCache(marketSymbol?: MarketSymbol): Promise<void> {
    return invalidatePriceCache(marketSymbol);
  }

  async checkPositionByPrice(
    execution: TradeExecution,
    currentPrice: number
  ): Promise<PositionCheckResult> {
    const result: PositionCheckResult = {
      executionId: execution.id,
      symbol: execution.symbol,
      action: 'NONE',
      currentPrice,
    };

    if (!execution.stopLoss && !execution.takeProfit) return result;

    return this.exitIfALegWasCrossed(execution, result);
  }

  async checkPositionGroupByPrice(executions: TradeExecution[], currentPrice: number): Promise<void> {
    const firstExecution = executions[0];
    if (!firstExecution) return;

    const groupKey = positionGroupKey(firstExecution);

    if (this.processingGroups.has(groupKey)) {
      logger.trace({ groupKey }, 'Skipping group check - already processing');
      return;
    }

    const crossed = consolidatedCrossedLeg(executions, firstExecution.side === 'LONG', currentPrice);
    if (!crossed) return;

    this.processingGroups.add(groupKey);

    try {
      if (await this.isOnPaperWallet(firstExecution)) await this.exitWholeGroup(executions, { crossed, groupKey, currentPrice });
      else await this.exitTradesOnTheirOwnLeg(executions, currentPrice);
    } finally {
      this.processingGroups.delete(groupKey);
    }
  }

  private async exitWholeGroup(
    executions: TradeExecution[],
    { crossed: { reason, triggerPrice }, groupKey, currentPrice }: { crossed: CrossedLeg; groupKey: string; currentPrice: number }
  ): Promise<void> {
    if (executions.every((execution) => hasExchangeOrderFor(execution, reason))) {
      logger.trace({ groupKey, reason }, 'All executions have exchange-side protection - skipping consolidated check');
      return;
    }

    const consolidated = reason === 'STOP_LOSS' ? { consolidatedSL: triggerPrice } : { consolidatedTP: triggerPrice };
    logger.info(
      { groupKey, reason, currentPrice, ...consolidated, executionCount: executions.length },
      `Consolidated ${reason === 'STOP_LOSS' ? 'stop loss' : 'take profit'} triggered (real-time) - closing all positions in group`
    );

    for (const execution of executions) await this.executeExit(execution, currentPrice, reason);
  }

  private async exitTradesOnTheirOwnLeg(executions: TradeExecution[], currentPrice: number): Promise<void> {
    for (const execution of executions) {
      const reason = ownCrossedLeg(execution, currentPrice)?.reason;
      if (!reason || hasExchangeOrderFor(execution, reason)) continue;

      logger.info({ executionId: execution.id, symbol: execution.symbol, reason, currentPrice }, 'Trade crossed its own price with no order on the exchange - closing it');
      await this.executeExit(execution, currentPrice, reason);
    }
  }

  private async isOnPaperWallet({ walletId }: TradeExecution): Promise<boolean> {
    const known = this.paperByWallet.get(walletId);
    if (known !== undefined) return known;

    const [wallet] = await db.select().from(wallets).where(eq(wallets.id, walletId)).limit(1);
    if (!wallet) return false;

    const isPaper = isPaperWallet(wallet);
    this.paperByWallet.set(walletId, isPaper);
    return isPaper;
  }

  async checkLiquidationRisk(futuresExecutions: TradeExecution[]): Promise<LiquidationRiskCheck[]> {
    return checkLiquidationRisk(futuresExecutions);
  }

  groupExecutionsByPosition(executions: TradeExecution[]): Map<string, TradeExecution[]> {
    const groups = new Map<string, TradeExecution[]>();

    for (const execution of executions) {
      const key = positionGroupKey(execution);
      const existing = groups.get(key) ?? [];
      existing.push(execution);
      groups.set(key, existing);
    }

    return groups;
  }

  private logUnprotectedPosition(execution: TradeExecution): void {
    const alertKey = `unprotected-${execution.id}`;
    const lastAlert = this.unprotectedAlerts.get(alertKey);
    const now = Date.now();

    if (lastAlert && now - lastAlert <= PROTECTION_CONFIG.UNPROTECTED_ALERT_COOLDOWN_MS) return;

    this.unprotectedAlerts.set(alertKey, now);

    logger.warn({ executionId: execution.id, symbol: execution.symbol },
      '[PositionMonitor] UNPROTECTED POSITION - no SL/TP');
  }
}

export const positionMonitorService = new PositionMonitorService();
