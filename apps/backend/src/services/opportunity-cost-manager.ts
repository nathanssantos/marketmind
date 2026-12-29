import type { MarketType } from '@marketmind/types';
import { OPPORTUNITY_COST_CONFIG, RISK_ALERT_LEVELS, RISK_ALERT_TYPES } from '@marketmind/types';
import { and, asc, eq, gte, inArray, lte } from 'drizzle-orm';
import { db } from '../db';
import type { TradeExecution, Wallet } from '../db/schema';
import { autoTradingConfig, klines, tradeExecutions, wallets } from '../db/schema';
import { calculatePnl, countCandlesHeld, isOpenedByHand, isStopBehindPrice, raiseStopPastFees, type CandleTimes } from '@marketmind/utils';
import { serializeError } from '../utils/errors';
import { formatPriceForBinance } from '../utils/formatters';
import { BinanceIpBannedError } from './binance-api-cache';
import { isPaperWallet } from './binance-client';
import { emitPositionClose } from './income-events';
import { logger } from './logger';
import { getMinNotionalFilterService } from './min-notional-filter';
import { priceCache } from './price-cache';
import type { ProtectionOrderResult } from './protection-orders';
import { updateStopLossOrder } from './protection-orders';
import { withProtectionTurn } from './protection-turn';
import { placedLegOf } from './user-stream/placed-protection-leg';
import { linkPlacedLegs } from './user-stream/protection-link-write';
import { getIntervalMs } from './backtesting/kline-fetcher';
import { closeExecutionAndBroadcast } from './wallet-broadcast';
import { getWebSocketService } from './websocket';
import {
  type OpportunityCostConfig,
  type StaleTradeCheck,
  parseNumeric,
  calculatePriceMovementPercent,
  calculateProfitPercent,
} from './opportunity-cost-types';

export type { OpportunityCostConfig, StaleTradeCheck };

const CANDLES_SEARCHED = 3;

interface ClosedCandleOfAMarket {
  symbol: string;
  interval: string;
  currentPrice: number;
}

const REASON_LEFT_ALONE = {
  autoCloseOnExchangeWallet: 'Stale trade left open: auto close does not act on a wallet that trades on an exchange',
  noExchangeStopToTighten: 'Stop not tightened: the position has no stop order on the exchange to move',
  spotExchangeWallet: 'Stop not tightened: stop tightening does not act on a spot wallet that trades on an exchange',
} as const;

type ReasonLeftAlone = keyof typeof REASON_LEFT_ALONE;

export class OpportunityCostManagerService {
  private readonly ALERT_COOLDOWN_MS = OPPORTUNITY_COST_CONFIG.ALERT_COOLDOWN_MS;
  private readonly MAX_LOCK_PERCENT = OPPORTUNITY_COST_CONFIG.MAX_LOCK_PERCENT;
  private readonly reasonsLeftAloneReported = new Set<string>();
  private readonly executionsAlertedForRefusedStop = new Set<string>();
  private readonly lastCountedCandleByTrade = new Map<string, number>();

  async checkAllPositions(): Promise<StaleTradeCheck[]> {
    const results: StaleTradeCheck[] = [];

    const openExecutions = await db
      .select()
      .from(tradeExecutions)
      .where(eq(tradeExecutions.status, 'open'));

    this.forgetClosedTrades(openExecutions);
    if (openExecutions.length === 0) return results;

    const executionsByWallet = new Map<string, TradeExecution[]>();
    for (const execution of openExecutions) {
      const existing = executionsByWallet.get(execution.walletId) ?? [];
      existing.push(execution);
      executionsByWallet.set(execution.walletId, existing);
    }

    const configByWallet = await this.getConfigs([...executionsByWallet.keys()]);

    for (const [walletId, executions] of executionsByWallet) {
      const config = configByWallet.get(walletId);
      if (!config?.opportunityCostEnabled) continue;

      for (const execution of executions) {
        try {
          const currentPrice = await this.getCurrentPrice(execution.symbol, execution.marketType ?? 'FUTURES');
          if (!currentPrice) continue;

          const check = await this.checkPosition(execution, config, currentPrice);
          results.push(check);

          if (check.recommendedAction !== 'NONE') {
            await this.handleStalePosition(execution, config, check, currentPrice);
          }
        } catch (error) {
          logger.error({
            executionId: execution.id,
            symbol: execution.symbol,
            error: serializeError(error),
          }, 'Error checking opportunity cost for position');
        }
      }
    }

    return results;
  }

  async checkPosition(
    execution: TradeExecution,
    config: OpportunityCostConfig,
    currentPrice: number
  ): Promise<StaleTradeCheck> {
    const entryPrice = parseNumeric(execution.entryPrice);
    const stopLoss = parseNumeric(execution.stopLoss);
    const barsInTrade = execution.barsInTrade ?? 0;
    const highestPrice = parseNumeric(execution.highestPriceSinceEntry) || entryPrice;
    const lowestPrice = parseNumeric(execution.lowestPriceSinceEntry) || entryPrice;

    const priceMovementPercent = calculatePriceMovementPercent(
      entryPrice,
      highestPrice,
      lowestPrice,
      execution.side
    );

    const profitPercent = calculateProfitPercent(entryPrice, currentPrice, execution.side);

    const isStale = barsInTrade >= config.maxHoldingPeriodBars &&
      priceMovementPercent < config.stalePriceThresholdPercent;

    let recommendedAction: StaleTradeCheck['recommendedAction'] = 'NONE';
    let newStopLoss: number | undefined;
    let reason: string | undefined;

    if (isStale) {
      switch (config.staleTradeAction) {
        case 'ALERT_ONLY':
          recommendedAction = 'ALERT';
          reason = `Trade stale after ${barsInTrade} bars with only ${priceMovementPercent.toFixed(2)}% movement`;
          break;
        case 'TIGHTEN_STOP':
          if (profitPercent > 0) {
            const tightenedStop = this.calculateTightenedStop(execution, config, currentPrice);
            if (tightenedStop === null) {
              recommendedAction = 'ALERT';
              reason = 'Trade stale but its profit does not cover the fees - alerting only';
              break;
            }
            recommendedAction = 'TIGHTEN';
            newStopLoss = tightenedStop;
            reason = `Tightening stop due to stale trade (${barsInTrade} bars, ${priceMovementPercent.toFixed(2)}% movement)`;
          } else {
            recommendedAction = 'ALERT';
            reason = `Trade stale but in loss - alerting only`;
          }
          break;
        case 'AUTO_CLOSE':
          recommendedAction = 'CLOSE';
          reason = `Auto-closing stale trade after ${barsInTrade} bars`;
          break;
      }
    } else if (config.timeBasedStopTighteningEnabled &&
               barsInTrade >= config.timeTightenAfterBars &&
               profitPercent > 0) {
      const potentialNewStop = this.calculateTightenedStop(execution, config, currentPrice);
      if (potentialNewStop && potentialNewStop !== stopLoss) {
        recommendedAction = 'TIGHTEN';
        newStopLoss = potentialNewStop;
        reason = `Time-based stop tightening after ${barsInTrade} bars`;
      }
    }

    return {
      executionId: execution.id,
      symbol: execution.symbol,
      side: execution.side,
      barsInTrade,
      priceMovementPercent,
      isStale,
      profitPercent,
      currentPrice,
      recommendedAction,
      newStopLoss,
      reason,
    };
  }

  async countClosedCandle({ symbol, interval, currentPrice }: ClosedCandleOfAMarket): Promise<void> {
    const openTrades = await db
      .select()
      .from(tradeExecutions)
      .where(and(
        eq(tradeExecutions.symbol, symbol),
        eq(tradeExecutions.entryInterval, interval),
        eq(tradeExecutions.status, 'open')
      ));
    if (openTrades.length === 0) return;

    const closedCandles = await this.lastClosedCandles(symbol, interval);
    const configByWallet = await this.getConfigs(openTrades.map((trade) => trade.walletId));

    for (const trade of openTrades) {
      const lastCounted = this.lastCountedCandleByTrade.get(trade.id);
      const { barsInTrade, lastCountedOpenTime } = countCandlesHeld({
        barsInTrade: trade.barsInTrade ?? 0,
        openedAt: trade.openedAt.getTime(),
        lastCountedOpenTime: lastCounted ?? null,
        closedCandles,
      });
      if (lastCountedOpenTime === null || lastCountedOpenTime === lastCounted) continue;

      this.lastCountedCandleByTrade.set(trade.id, lastCountedOpenTime);
      try {
        await this.storeBarsInTrade(trade, { barsInTrade, currentPrice, config: configByWallet.get(trade.walletId) });
      } catch (error) {
        if (lastCounted === undefined) this.lastCountedCandleByTrade.delete(trade.id);
        else this.lastCountedCandleByTrade.set(trade.id, lastCounted);
        throw error;
      }
    }
  }

  private async lastClosedCandles(symbol: string, interval: string): Promise<CandleTimes[]> {
    const now = Date.now();
    const candles = await db
      .select({ openTime: klines.openTime, closeTime: klines.closeTime })
      .from(klines)
      .where(and(
        eq(klines.symbol, symbol),
        eq(klines.interval, interval),
        gte(klines.openTime, new Date(now - CANDLES_SEARCHED * getIntervalMs(interval))),
        lte(klines.closeTime, new Date(now))
      ))
      .orderBy(asc(klines.openTime));

    return candles.map(({ openTime, closeTime }) => ({ openTime: openTime.getTime(), closeTime: closeTime.getTime() }));
  }

  private async storeBarsInTrade(
    trade: TradeExecution,
    { barsInTrade, currentPrice, config }: { barsInTrade: number; currentPrice: number; config: OpportunityCostConfig | undefined }
  ): Promise<void> {
    const entryPrice = parseNumeric(trade.entryPrice);
    const highestPrice = Math.max(parseNumeric(trade.highestPriceSinceEntry) || entryPrice, currentPrice);
    const lowestPrice = Math.min(parseNumeric(trade.lowestPriceSinceEntry) || entryPrice, currentPrice);
    const threshold = config?.stalePriceThresholdPercent ?? OPPORTUNITY_COST_CONFIG.DEFAULT_STALE_THRESHOLD_PERCENT;
    const priceMovementPercent = calculatePriceMovementPercent(entryPrice, highestPrice, lowestPrice, trade.side);

    await db
      .update(tradeExecutions)
      .set({
        barsInTrade,
        highestPriceSinceEntry: highestPrice.toString(),
        lowestPriceSinceEntry: lowestPrice.toString(),
        updatedAt: new Date(),
        ...(priceMovementPercent >= threshold ? { lastPriceMovementBar: barsInTrade } : {}),
      })
      .where(and(eq(tradeExecutions.id, trade.id), eq(tradeExecutions.status, 'open')));
  }

  private forgetClosedTrades(openExecutions: TradeExecution[]): void {
    const openIds = new Set(openExecutions.map((execution) => execution.id));
    for (const executionId of this.lastCountedCandleByTrade.keys()) {
      if (!openIds.has(executionId)) this.lastCountedCandleByTrade.delete(executionId);
    }
  }

  async handleStalePosition(
    execution: TradeExecution,
    _config: OpportunityCostConfig,
    check: StaleTradeCheck,
    currentPrice: number
  ): Promise<void> {
    const wsService = getWebSocketService();

    switch (check.recommendedAction) {
      case 'ALERT':
        await this.sendStaleTradeAlert(execution, check);
        break;

      case 'TIGHTEN': {
        const wallet = await this.walletOf(execution);

        if (wallet && !isPaperWallet(wallet)) {
          await withProtectionTurn(execution.id, () => this.tightenExchangeStop(execution, wallet, check));
          break;
        }

        if (check.newStopLoss) {
          await this.applyStopTightening(execution, check.newStopLoss, check.reason);
          if (wsService) {
            wsService.emitPositionUpdate(execution.walletId, {
              ...execution,
              stopLoss: check.newStopLoss.toString(),
            });
          }
        }
        break;
      }

      case 'CLOSE': {
        const wallet = await this.walletOf(execution);

        if (wallet && !isPaperWallet(wallet)) {
          this.warnOnceWhyLeftAlone('autoCloseOnExchangeWallet', execution, wallet);
          break;
        }

        logger.info({
          executionId: execution.id,
          symbol: execution.symbol,
          barsInTrade: check.barsInTrade,
          reason: check.reason,
        }, 'Auto-closing stale trade');

        const entryPrice = parseNumeric(execution.entryPrice);
        const quantity = parseNumeric(execution.quantity);
        const leverage = execution.leverage ?? 1;
        const accumulatedFunding = parseNumeric(execution.accumulatedFunding);
        const partialClosePnl = parseNumeric(execution.partialClosePnl);

        const pnlResult = calculatePnl({
          entryPrice,
          exitPrice: currentPrice,
          quantity,
          side: execution.side,
          marketType: (execution.marketType ?? 'FUTURES'),
          leverage,
          accumulatedFunding,
        });

        const finalPnl = pnlResult.netPnl + partialClosePnl;

        await closeExecutionAndBroadcast(execution, {
          exitPrice: currentPrice,
          exitReason: 'STALE_TRADE',
          exitSource: 'OPPORTUNITY_COST',
          pnl: finalPnl,
          pnlPercent: pnlResult.pnlPercent,
          fees: pnlResult.totalFees,
        });

        if (wallet) {
          await emitPositionClose({
            wallet,
            execution: { id: execution.id, userId: execution.userId, symbol: execution.symbol },
            grossPnl: pnlResult.grossPnl,
            totalFees: pnlResult.totalFees,
            accumulatedFunding,
          });
        }

        if (wsService) {
          wsService.emitPositionUpdate(execution.walletId, {
            ...execution,
            status: 'closed',
            exitPrice: currentPrice.toString(),
            exitReason: 'STALE_TRADE',
          });
          wsService.emitNotification(execution.walletId, {
            type: 'warning',
            title: 'Trade Auto-Closed',
            message: `${execution.symbol} closed due to stale trade (${check.barsInTrade} bars)`,
          });
        }
        break;
      }

      case 'NONE':
        // No action — health check passed without issues
        break;
    }
  }

  private async walletOf(execution: TradeExecution): Promise<Wallet | undefined> {
    const [wallet] = await db
      .select()
      .from(wallets)
      .where(eq(wallets.id, execution.walletId))
      .limit(1);
    return wallet;
  }

  private warnOnceWhyLeftAlone(reason: ReasonLeftAlone, execution: TradeExecution, wallet: Wallet): void {
    const reported = `${reason}:${execution.id}`;
    if (this.reasonsLeftAloneReported.has(reported)) return;
    this.reasonsLeftAloneReported.add(reported);

    logger.warn({
      executionId: execution.id,
      walletId: execution.walletId,
      walletType: wallet.walletType,
      symbol: execution.symbol,
      barsInTrade: execution.barsInTrade ?? 0,
    }, REASON_LEFT_ALONE[reason]);
  }

  private async tightenExchangeStop(checked: TradeExecution, wallet: Wallet, check: StaleTradeCheck): Promise<void> {
    const [execution] = await db
      .select()
      .from(tradeExecutions)
      .where(and(eq(tradeExecutions.id, checked.id), eq(tradeExecutions.status, 'open')))
      .limit(1);
    if (!execution) return;
    if (execution.stopLoss !== checked.stopLoss || execution.entryPrice !== checked.entryPrice) return;

    if ((execution.marketType ?? 'FUTURES') !== 'FUTURES') {
      this.warnOnceWhyLeftAlone('spotExchangeWallet', execution, wallet);
      return;
    }

    const currentStop = parseNumeric(execution.stopLoss);
    const hasStopOrderOnExchange = Boolean(execution.stopLossAlgoId ?? execution.stopLossOrderId);
    if (!currentStop || !hasStopOrderOnExchange) {
      this.warnOnceWhyLeftAlone('noExchangeStopToTighten', execution, wallet);
      return;
    }

    if (!check.newStopLoss) return;

    const tightenedStop = await this.roundToExchangeTick(execution.symbol, check.newStopLoss);
    const isTighter = execution.side === 'LONG' ? tightenedStop > currentStop : tightenedStop < currentStop;
    if (!isTighter) return;

    const movedStop = await this.moveExchangeStop(execution, wallet, { from: currentStop, to: tightenedStop });
    if (!movedStop) return;

    const movedStopOnRow = {
      stopLoss: tightenedStop.toString(),
      stopLossAlgoId: movedStop.algoId ?? null,
      stopLossOrderId: movedStop.orderId ?? null,
      stopLossIsAlgo: movedStop.isAlgoOrder,
    };

    const originalStopLoss = (parseNumeric(execution.originalStopLoss) || currentStop).toString();
    const leg = placedLegOf({ wallet, execution, field: 'stopLoss', result: movedStop, update: { stopLoss: movedStopOnRow.stopLoss, originalStopLoss } });
    const { missed } = await linkPlacedLegs({ executionId: execution.id, symbol: execution.symbol, legs: [leg] });
    if (missed.length > 0) return;

    logger.info({
      executionId: execution.id,
      symbol: execution.symbol,
      oldStopLoss: currentStop,
      newStopLoss: tightenedStop,
      reason: check.reason,
    }, 'Moved the exchange stop to the tightened price');

    getWebSocketService()?.emitPositionUpdate(execution.walletId, { ...execution, ...movedStopOnRow });
  }

  private async roundToExchangeTick(symbol: string, price: number): Promise<number> {
    const futuresFilters = await getMinNotionalFilterService().getSymbolFilters('FUTURES');
    return parseFloat(formatPriceForBinance(price, futuresFilters.get(symbol)?.tickSize?.toString()));
  }

  private async moveExchangeStop(
    execution: TradeExecution,
    wallet: Wallet,
    stop: { from: number; to: number },
  ): Promise<ProtectionOrderResult | null> {
    try {
      const movedStop = await updateStopLossOrder({
        wallet,
        symbol: execution.symbol,
        side: execution.side,
        quantity: parseNumeric(execution.quantity),
        triggerPrice: stop.to,
        marketType: 'FUTURES',
        currentAlgoId: execution.stopLossAlgoId,
        currentOrderId: execution.stopLossOrderId,
        currentTriggerPrice: execution.stopLoss,
        executionId: execution.id,
      });
      this.executionsAlertedForRefusedStop.delete(execution.id);
      return movedStop;
    } catch (error) {
      if (error instanceof BinanceIpBannedError) throw error;
      this.reportRefusedStop(execution, stop, error);
      return null;
    }
  }

  private reportRefusedStop(execution: TradeExecution, stop: { from: number; to: number }, error: unknown): void {
    const refusal = serializeError(error);

    logger.error({
      executionId: execution.id,
      symbol: execution.symbol,
      stopLoss: stop.from,
      refusedStopLoss: stop.to,
      error: refusal,
    }, 'Exchange refused the tightened stop: the stop order and the row stay as they were');

    if (this.executionsAlertedForRefusedStop.has(execution.id)) return;
    this.executionsAlertedForRefusedStop.add(execution.id);

    getWebSocketService()?.emitRiskAlert(execution.walletId, {
      type: RISK_ALERT_TYPES.ENTRY_PROTECTION_FAILED,
      level: RISK_ALERT_LEVELS.WARNING,
      positionId: execution.id,
      symbol: execution.symbol,
      message: `Stop loss was not moved to ${stop.to} and stays at ${stop.from}: ${refusal}`,
      translation: {
        key: 'stopNotMoved',
        params: { symbol: execution.symbol, from: String(stop.from), to: String(stop.to), reason: refusal },
      },
      timestamp: Date.now(),
    });
  }

  private calculateTightenedStop(execution: TradeExecution, config: OpportunityCostConfig, currentPrice: number): number | null {
    const { side } = execution;
    const entryPrice = parseNumeric(execution.entryPrice);
    const currentStopLoss = parseNumeric(execution.stopLoss);
    const barsInTrade = execution.barsInTrade ?? 0;

    const barsOverThreshold = Math.max(0, barsInTrade - config.timeTightenAfterBars);
    const lockPercent = Math.min(barsOverThreshold * config.timeTightenPercentPerBar, this.MAX_LOCK_PERCENT);
    const lockAmount = Math.abs(currentPrice - entryPrice) * (lockPercent / 100);

    const newStopLoss = side === 'LONG'
      ? Math.max(entryPrice + lockAmount, currentStopLoss)
      : Math.min(entryPrice - lockAmount, currentStopLoss);
    if (isOpenedByHand(execution)) return newStopLoss;

    const fees = { marketType: execution.marketType ?? 'FUTURES' };
    const stop = raiseStopPastFees({ stop: newStopLoss, entryPrice, side, fees });
    return isStopBehindPrice({ stop, price: currentPrice, side }) ? stop : null;
  }

  private async applyStopTightening(
    execution: TradeExecution,
    newStopLoss: number,
    reason?: string
  ): Promise<void> {
    const currentStopLoss = parseNumeric(execution.stopLoss);
    const originalStopLoss = parseNumeric(execution.originalStopLoss) || currentStopLoss;

    await db
      .update(tradeExecutions)
      .set({
        stopLoss: newStopLoss.toString(),
        originalStopLoss: originalStopLoss.toString(),
        updatedAt: new Date(),
      })
      .where(eq(tradeExecutions.id, execution.id));

    logger.info({
      executionId: execution.id,
      symbol: execution.symbol,
      oldStopLoss: currentStopLoss,
      newStopLoss,
      reason,
    }, 'Applied time-based stop tightening');
  }

  private async sendStaleTradeAlert(
    execution: TradeExecution,
    check: StaleTradeCheck
  ): Promise<void> {
    const now = new Date();
    const lastAlertTime = execution.opportunityCostAlertSentAt?.getTime() ?? 0;

    if (now.getTime() - lastAlertTime < this.ALERT_COOLDOWN_MS) {
      return;
    }

    await db
      .update(tradeExecutions)
      .set({
        opportunityCostAlertSentAt: now,
        updatedAt: now,
      })
      .where(eq(tradeExecutions.id, execution.id));

    const wsService = getWebSocketService();
    if (wsService) {
      wsService.emitNotification(execution.walletId, {
        type: 'warning',
        title: 'Stale Trade Alert',
        message: `${execution.symbol} has been in trade for ${check.barsInTrade} bars with only ${check.priceMovementPercent.toFixed(2)}% movement`,
      });
    }

    logger.info({
      executionId: execution.id,
      symbol: execution.symbol,
      barsInTrade: check.barsInTrade,
      priceMovementPercent: check.priceMovementPercent,
    }, 'Sent stale trade alert');
  }

  private async getConfigs(walletIds: string[]): Promise<Map<string, OpportunityCostConfig>> {
    const configs = await db
      .select()
      .from(autoTradingConfig)
      .where(inArray(autoTradingConfig.walletId, [...new Set(walletIds)]));

    return new Map(configs.map((config) => [config.walletId, {
      opportunityCostEnabled: config.opportunityCostEnabled,
      maxHoldingPeriodBars: config.maxHoldingPeriodBars,
      stalePriceThresholdPercent: parseFloat(config.stalePriceThresholdPercent),
      staleTradeAction: config.staleTradeAction,
      timeBasedStopTighteningEnabled: config.timeBasedStopTighteningEnabled,
      timeTightenAfterBars: config.timeTightenAfterBars,
      timeTightenPercentPerBar: parseFloat(config.timeTightenPercentPerBar),
    }]));
  }

  private async getCurrentPrice(symbol: string, marketType: MarketType): Promise<number | null> {
    try {
      return await priceCache.fetchPrice(symbol, marketType);
    } catch (error) {
      logger.error({
        symbol,
        marketType,
        error: serializeError(error),
      }, 'Error fetching current price');
      return null;
    }
  }
}

export const opportunityCostManagerService = new OpportunityCostManagerService();
