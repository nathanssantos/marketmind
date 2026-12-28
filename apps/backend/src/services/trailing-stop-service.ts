import { calculateSwingPoints } from '../lib/indicators';
import type { FibonacciProjectionData, Interval, Kline as KlineType, MarketType, TrailingStopOptimizationConfig } from '@marketmind/types';
import { executionTrails, resolveManualTrailingActivation, resolveTrailingActivationMode } from '@marketmind/utils';
import { PineIndicatorService } from './pine/PineIndicatorService';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db';
import type { SymbolTrailingStopOverride, TradeExecution } from '../db/schema';
import { autoTradingConfig, klines, setupDetections, symbolTrailingStopOverrides, tradeExecutions, wallets } from '../db/schema';
import { serializeError } from '../utils/errors';
import { formatPrice } from '../utils/formatters';
import { logger } from './logger';
import { applyStopLossUpdate } from './trailing-stop-apply';
import {
    calculateProfitPercent,
    shouldUpdateStopLoss,
} from './trailing-stop-core';
import {
    calculateAutoStopOffset,
    computeTrailingStop,
    DEFAULT_TRAILING_STOP_CONFIG,
    resolveTrailingStopConfig,
    type TrailingStopInput,
    type TrailingStopUpdate,
} from './trailing-stop-config';
import { forgetMissingStopsNowInPlace } from './trailing-stop-missing-order';
import { withPlacementsInForce } from './trailing-stop-placement';
import { TRAILING_STOP_KLINES_READ, type TrailingKlineStream } from './trailing-stop-klines';
import { getCurrentPrice } from './trailing-stop-price';
import { calculateATRPercent, getVolatilityProfile } from './volatility-profile';
import { getWebSocketService } from './websocket';

const MIN_KLINES_TO_TRAIL = 20;

export class TrailingStopService {
  private config: TrailingStopOptimizationConfig;
  private executionsWarnedAboutMissingKlines = new Set<string>();

  constructor(config?: Partial<TrailingStopOptimizationConfig>) {
    this.config = { ...DEFAULT_TRAILING_STOP_CONFIG, ...config };
  }

  updateConfig(config: Partial<TrailingStopOptimizationConfig>): void {
    this.config = { ...this.config, ...config };
  }

  getConfig(): TrailingStopOptimizationConfig {
    return { ...this.config };
  }

  private getCurrentPrice = getCurrentPrice;
  private applyStopLossUpdate = applyStopLossUpdate;

  private async openExecutionsThatTrail(): Promise<TradeExecution[]> {
    const openExecutions = await db
      .select()
      .from(tradeExecutions)
      .where(eq(tradeExecutions.status, 'open'));

    if (openExecutions.length === 0) return openExecutions;

    return this.filterByTrailingStopEnabled(openExecutions);
  }

  async klineStreamsRead(): Promise<TrailingKlineStream[]> {
    const executions = await this.openExecutionsThatTrail();
    if (executions.length === 0) return [];

    const walletRows = await db
      .select({ id: wallets.id, exchange: wallets.exchange })
      .from(wallets)
      .where(inArray(wallets.id, [...new Set(executions.map(e => e.walletId))]));
    const interactiveBrokersWallets = new Set(walletRows.filter(w => w.exchange === 'INTERACTIVE_BROKERS').map(w => w.id));

    const streams: TrailingKlineStream[] = [];
    for (const execution of executions) {
      const interval = await this.resolveIndicatorInterval(execution);
      if (!interval) continue;
      streams.push({
        exchange: interactiveBrokersWallets.has(execution.walletId) ? 'INTERACTIVE_BROKERS' : 'BINANCE',
        marketType: execution.marketType === 'FUTURES' ? 'FUTURES' : 'SPOT',
        symbol: execution.symbol,
        interval,
      });
    }
    return streams;
  }

  async updateTrailingStops(): Promise<TrailingStopUpdate[]> {
    const updates: TrailingStopUpdate[] = [];

    const enabledExecutions = await this.openExecutionsThatTrail();

    if (enabledExecutions.length === 0) return updates;
    forgetMissingStopsNowInPlace(enabledExecutions);

    const executionGroups = this.groupExecutionsBySymbol(enabledExecutions);

    for (const [symbol, executions] of executionGroups) {
      try {
        const groupUpdates = await this.processSymbolGroup(symbol, executions);
        updates.push(...groupUpdates);
      } catch (error) {
        logger.error({
          symbol,
          error: serializeError(error),
        }, 'Error processing trailing stops for symbol');
      }
    }

    return updates;
  }

  private async filterByTrailingStopEnabled(executions: TradeExecution[]): Promise<TradeExecution[]> {
    const walletIds = [...new Set(executions.map(e => e.walletId))];

    if (walletIds.length === 0) return executions;

    const configs = await db
      .select({ walletId: autoTradingConfig.walletId, trailingStopEnabled: autoTradingConfig.trailingStopEnabled })
      .from(autoTradingConfig)
      .where(inArray(autoTradingConfig.walletId, walletIds));

    const overrides = await db
      .select()
      .from(symbolTrailingStopOverrides)
      .where(inArray(symbolTrailingStopOverrides.walletId, walletIds));

    const overrideMap = new Map<string, SymbolTrailingStopOverride>();
    for (const override of overrides) {
      overrideMap.set(`${override.walletId}:${override.symbol}`, override);
    }

    const enabledWallets = new Set<string>();
    for (const config of configs) {
      if (config.trailingStopEnabled !== false) {
        enabledWallets.add(config.walletId);
      }
    }

    for (const walletId of walletIds) {
      if (!configs.some(c => c.walletId === walletId)) {
        enabledWallets.add(walletId);
      }
    }

    return executions.filter(execution => executionTrails({
      execution,
      symbolConfig: overrideMap.get(`${execution.walletId}:${execution.symbol}`),
      walletConfig: { trailingStopEnabled: enabledWallets.has(execution.walletId) },
    }));
  }

  private groupExecutionsBySymbol(executions: TradeExecution[]): Map<string, TradeExecution[]> {
    const groups = new Map<string, TradeExecution[]>();

    for (const execution of executions) {
      const existing = groups.get(execution.symbol) ?? [];
      existing.push(execution);
      groups.set(execution.symbol, existing);
    }

    return groups;
  }

  private async resolveIndicatorInterval(execution: TradeExecution): Promise<string | null> {
    const override = await db.query.symbolTrailingStopOverrides.findFirst({
      where: and(
        eq(symbolTrailingStopOverrides.walletId, execution.walletId),
        eq(symbolTrailingStopOverrides.symbol, execution.symbol)
      ),
    });
    const walletCfg = await db.query.autoTradingConfig.findFirst({
      where: eq(autoTradingConfig.walletId, execution.walletId),
    });

    const configuredInterval = override?.useIndividualConfig && override.indicatorInterval
      ? override.indicatorInterval
      : walletCfg?.trailingStopIndicatorInterval ?? null;

    if (configuredInterval) return configuredInterval;
    if (!execution.setupId) return '30m';

    const setup = await db.query.setupDetections.findFirst({
      where: eq(setupDetections.id, execution.setupId),
    });

    if (!setup) {
      logger.warn({ executionId: execution.id, setupId: execution.setupId }, 'Setup not found for execution');
      return null;
    }

    return setup.interval;
  }

  private warnOnceAboutMissingKlines(executions: TradeExecution[], stored: { symbol: string; interval: string; marketType: string; storedKlines: number }): void {
    for (const execution of executions) {
      if (this.executionsWarnedAboutMissingKlines.has(execution.id)) continue;
      this.executionsWarnedAboutMissingKlines.add(execution.id);
      logger.warn({ executionId: execution.id, ...stored, neededKlines: MIN_KLINES_TO_TRAIL }, 'Trailing stop skipped: too few stored candles on its interval');
    }
  }

  private async processSymbolGroup(
    symbol: string,
    executions: TradeExecution[]
  ): Promise<TrailingStopUpdate[]> {
    const updates: TrailingStopUpdate[] = [];

    const executionsByCandles = new Map<string, { interval: string; marketType: MarketType; executions: TradeExecution[] }>();

    for (const execution of executions) {
      const interval = await this.resolveIndicatorInterval(execution);
      if (!interval) continue;

      const marketType = execution.marketType === 'FUTURES' ? 'FUTURES' : 'SPOT';
      const candlesKey = `${marketType}:${interval}`;
      const group = executionsByCandles.get(candlesKey) ?? { interval, marketType, executions: [] };
      group.executions.push(execution);
      executionsByCandles.set(candlesKey, group);
    }

    for (const { interval, marketType: execMarketType, executions: groupExecutions } of executionsByCandles.values()) {
      const klinesData = await db.query.klines.findMany({
        where: and(
          eq(klines.symbol, symbol),
          eq(klines.interval, interval),
          eq(klines.marketType, execMarketType)
        ),
        orderBy: [desc(klines.openTime)],
        limit: TRAILING_STOP_KLINES_READ,
      });

      if (klinesData.length < MIN_KLINES_TO_TRAIL) {
        this.warnOnceAboutMissingKlines(groupExecutions, { symbol, interval, marketType: execMarketType, storedKlines: klinesData.length });
        continue;
      }

      klinesData.reverse();

      const mappedKlines: KlineType[] = klinesData.map((k) => ({
        symbol: k.symbol,
        interval: k.interval as Interval,
        openTime: k.openTime.getTime(),
        closeTime: k.closeTime.getTime(),
        open: k.open,
        high: k.high,
        low: k.low,
        close: k.close,
        volume: k.volume,
        quoteVolume: k.quoteVolume ?? '0',
        trades: k.trades ?? 0,
        takerBuyBaseVolume: k.takerBuyBaseVolume ?? '0',
        takerBuyQuoteVolume: k.takerBuyQuoteVolume ?? '0',
      }));

      const currentPrice = await this.getCurrentPrice(symbol, execMarketType);
      const { swingPoints } = calculateSwingPoints(mappedKlines, this.config.swingLookback);

      let currentATR: number | undefined;
      if (this.config.useATRMultiplier) {
        const pineService = new PineIndicatorService();
        const atrValues = await pineService.compute('atr', mappedKlines, { period: 14 });
        const lastAtr = atrValues.length > 0 ? atrValues[atrValues.length - 1] : null;
        currentATR = lastAtr !== null ? lastAtr : undefined;
      }

      let effectiveConfig = this.config;
      if (this.config.useVolatilityBasedThresholds && currentATR && currentATR > 0 && currentPrice > 0) {
        const atrPercent = calculateATRPercent(currentATR, currentPrice);
        const marketType = this.config.marketType ?? 'FUTURES';
        const useBnbDiscount = this.config.useBnbDiscount ?? false;
        const profile = getVolatilityProfile(atrPercent, { marketType, useBnbDiscount });

        effectiveConfig = {
          ...this.config,
          atrMultiplier: profile.atrMultiplier,
          minTrailingDistancePercent: profile.minTrailingDistance,
          marketType,
          useBnbDiscount,
        };
      }

      const symbolOverrides = await db
        .select()
        .from(symbolTrailingStopOverrides)
        .where(and(
          inArray(symbolTrailingStopOverrides.walletId, [...new Set(groupExecutions.map(e => e.walletId))]),
          eq(symbolTrailingStopOverrides.symbol, symbol)
        ));
      const overridesInForce = await Promise.all(symbolOverrides.map(withPlacementsInForce));
      const symbolOverrideByWallet = new Map(overridesInForce.map(override => [override.walletId, override]));

      for (const execution of groupExecutions) {
        const symbolOverride = symbolOverrideByWallet.get(execution.walletId);
        const walletConfig = await db.query.autoTradingConfig.findFirst({
          where: eq(autoTradingConfig.walletId, execution.walletId),
        });

        const activationMode = resolveTrailingActivationMode({ side: execution.side, symbolConfig: symbolOverride, walletConfig });

        if (activationMode === 'manual') {
          const isLong = execution.side === 'LONG';
          const entryPrice = parseFloat(execution.entryPrice);
          const manualActivation = resolveManualTrailingActivation({ side: execution.side, entryPrice, symbolConfig: symbolOverride });

          if (manualActivation.kind === 'never' || !symbolOverride) continue;

          if (manualActivation.kind === 'atPrice') {
            const activationPrice = manualActivation.price;
            const crossed = isLong ? currentPrice >= activationPrice : currentPrice <= activationPrice;
            if (!crossed) continue;

            const startedNow = isLong
              ? { manualTrailingActivatedLong: true, trailingActivationSetAtLong: symbolOverride.trailingActivationSetAtLong ?? new Date() }
              : { manualTrailingActivatedShort: true, trailingActivationSetAtShort: symbolOverride.trailingActivationSetAtShort ?? new Date() };
            await db.update(symbolTrailingStopOverrides)
              .set({ ...startedNow, updatedAt: new Date() })
              .where(eq(symbolTrailingStopOverrides.id, symbolOverride.id));

            logger.info({
              symbol,
              side: execution.side,
              activationPrice,
              currentPrice,
              activationPercent: activationPrice / entryPrice,
            }, 'Trailing stop auto-activated: price crossed activation line');

            const wsService = getWebSocketService();
            wsService?.emitRiskAlert(execution.walletId, {
              type: 'TRAILING_ACTIVATED',
              level: 'info',
              symbol,
              message: `Trailing stop ${execution.side} activated for ${symbol} — price crossed ${formatPrice(activationPrice)}`,
              data: { side: execution.side, activationPrice, currentPrice },
              timestamp: Date.now(),
            });
          }
        }

        let fibonacciProjection: FibonacciProjectionData | null = null;
        if (execution.fibonacciProjection) {
          try {
            fibonacciProjection = JSON.parse(execution.fibonacciProjection) as FibonacciProjectionData;
          } catch {
            logger.warn({ executionId: execution.id }, 'Failed to parse Fibonacci projection data');
          }
        }

        const useFibonacciThresholds = !!fibonacciProjection?.levels?.length;

        const resolved = resolveTrailingStopConfig(
          execution.side,
          symbolOverride ?? null,
          walletConfig ?? null,
          effectiveConfig
        );

        const executionConfig: TrailingStopOptimizationConfig = {
          ...resolved,
          useFibonacciThresholds,
        };

        const update = this.calculateTrailingStopWithConfig(
          execution,
          currentPrice,
          swingPoints,
          mappedKlines,
          currentATR,
          executionConfig,
          fibonacciProjection
        );

        if (update) {
          let offsetPercent = resolved.trailingStopOffsetPercent ?? 0;
          if (resolved.trailingDistanceMode === 'auto' && currentATR && currentATR > 0 && currentPrice > 0) {
            const atrPct = calculateATRPercent(currentATR, currentPrice);
            offsetPercent = calculateAutoStopOffset(atrPct);
          }

          if (offsetPercent > 0) {
            const isLong = execution.side === 'LONG';
            update.newStopLoss = isLong
              ? update.newStopLoss * (1 - offsetPercent)
              : update.newStopLoss * (1 + offsetPercent);
          }

          const currentStopLoss = execution.stopLoss ? parseFloat(execution.stopLoss) : null;
          if (!shouldUpdateStopLoss(update.newStopLoss, currentStopLoss, execution.side === 'LONG')) continue;

          const profitPct = calculateProfitPercent(parseFloat(execution.entryPrice), currentPrice, execution.side === 'LONG');
          logger.info({
            executionId: execution.id,
            symbol: execution.symbol,
            side: execution.side,
            entryPrice: parseFloat(execution.entryPrice),
            currentPrice,
            profitPercent: `${(profitPct * 100).toFixed(2)}%`,
            oldStopLoss: currentStopLoss,
            newStopLoss: update.newStopLoss,
            reason: update.reason,
            isFirstActivation: update.isFirstActivation,
            offsetPercent: offsetPercent > 0 ? `${(offsetPercent * 100).toFixed(2)}%` : undefined,
          }, 'Trailing stop updated');

          const applied = await this.applyStopLossUpdate(execution, update.newStopLoss, update.oldStopLoss, update.isFirstActivation, update.currentExtremePrice);
          if (applied) updates.push(update);
        }
      }
    }

    return updates;
  }

  private calculateTrailingStopWithConfig(
    execution: TradeExecution,
    currentPrice: number,
    swingPoints: Array<{ index: number; type: 'high' | 'low'; price: number; timestamp: number }>,
    _klines: KlineType[],
    atr: number | undefined,
    config: TrailingStopOptimizationConfig,
    fibonacciProjection: FibonacciProjectionData | null = null
  ): TrailingStopUpdate | null {
    const entryPrice = parseFloat(execution.entryPrice);
    const currentStopLoss = execution.stopLoss ? parseFloat(execution.stopLoss) : null;
    const isLong = execution.side === 'LONG';

    const entryTime = new Date(execution.openedAt).getTime();
    const now = Date.now();

    const klinesFromEntry = _klines.filter(k => k.closeTime > entryTime);

    if (klinesFromEntry.length === 0) return null;

    const entryCandle = klinesFromEntry[0]!;

    if (now < entryCandle.closeTime) return null;

    const klinesForTrailing = klinesFromEntry.slice(1);
    const firstKlineAfterTrailingStarts = klinesForTrailing[0];

    const swingPointsAfterEntry = swingPoints.filter(sp =>
      firstKlineAfterTrailingStarts ? sp.timestamp >= firstKlineAfterTrailingStarts.openTime : sp.timestamp >= entryCandle.closeTime
    );

    let highestPrice: number | undefined;
    let lowestPrice: number | undefined;

    if (execution.trailingActivatedAt) {
      highestPrice = execution.highestPriceSinceTrailingActivation
        ? parseFloat(execution.highestPriceSinceTrailingActivation)
        : currentPrice;
      lowestPrice = execution.lowestPriceSinceTrailingActivation
        ? parseFloat(execution.lowestPriceSinceTrailingActivation)
        : currentPrice;

      if (isLong && currentPrice > highestPrice) {
        highestPrice = currentPrice;
      } else if (!isLong && currentPrice < lowestPrice) {
        lowestPrice = currentPrice;
      }
    } else {
      highestPrice = currentPrice;
      lowestPrice = currentPrice;
    }

    const takeProfit = execution.takeProfit ? parseFloat(execution.takeProfit) : null;

    const input: TrailingStopInput = {
      entryPrice,
      currentPrice,
      currentStopLoss,
      side: execution.side,
      takeProfit,
      swingPoints: swingPointsAfterEntry.map(sp => ({ price: sp.price, type: sp.type })),
      atr,
      highestPrice: isLong ? highestPrice : undefined,
      lowestPrice: isLong ? undefined : lowestPrice,
      fibonacciProjection,
    };

    const result = computeTrailingStop(input, config);

    if (!result) return null;

    const isFirstActivation = !execution.trailingActivatedAt;

    const profitPercent = calculateProfitPercent(entryPrice, currentPrice, execution.side === 'LONG');

    logger.trace({
      executionId: execution.id,
      symbol: execution.symbol,
      side: execution.side,
      entryPrice,
      currentPrice,
      profitPercent: `${(profitPercent * 100).toFixed(2)}%`,
      oldStopLoss: currentStopLoss,
      newStopLoss: result.newStopLoss,
      reason: result.reason,
      isFirstActivation,
    }, 'Trailing stop candidate computed (pre-offset)');

    return {
      executionId: execution.id,
      oldStopLoss: currentStopLoss,
      newStopLoss: result.newStopLoss,
      reason: result.reason,
      isFirstActivation,
      currentExtremePrice: isLong ? highestPrice : lowestPrice,
    };
  }

}

export const trailingStopService = new TrailingStopService();
