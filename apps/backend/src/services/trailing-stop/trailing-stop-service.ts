import { calculateSwingPoints, resolveTrailingDistances } from '@marketmind/trading-core';
import type { FibonacciProjectionData, Kline, MarketType, TrailingStopOptimizationConfig } from '@marketmind/types';
import { executionTrails, isOpenedByHand, placeTrailingStop, resolveTrailingOffset } from '@marketmind/utils';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db';
import type { AutoTradingConfig, SymbolTrailingStopOverride, TradeExecution } from '../../db/schema';
import { klines, tradeExecutions, wallets } from '../../db/schema';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';
import { mapDbKlinesReversed } from '../../utils/kline-mapper';
import { PineIndicatorService } from '../pine/PineIndicatorService';
import { applyStopLossUpdate } from './trailing-stop-apply';
import { computeTrailingCandidate, formatProfitPercent, type TrailingReading } from './trailing-stop-candidate';
import {
  calculateAutoStopOffset,
  DEFAULT_TRAILING_STOP_CONFIG,
  resolveTrailingStopConfig,
  type TrailingStopUpdate,
} from './trailing-stop-config';
import { hasFibonacciLevels, shouldUpdateStopLoss } from './trailing-stop-core';
import { TRAILING_STOP_KLINES_READ, type TrailingKlineStream } from './trailing-stop-klines';
import { isHeldByManualActivation } from './trailing-stop-manual-activation';
import { forgetMissingStopsNowInPlace } from './trailing-stop-missing-order';
import { withPlacementsInForce } from './trailing-stop-placement';
import { getCurrentPrice } from './trailing-stop-price';
import { loadTrailingSettings, type TrailingSettings } from './trailing-stop-settings';

const MIN_KLINES_TO_TRAIL = 20;
const INTERVAL_OF_TRADES_OPENED_BY_HAND = '30m';

interface ComputedMove {
  update: TrailingStopUpdate;
  resolved: TrailingStopOptimizationConfig;
  currentStopLoss: number | null;
  currentPrice: number;
  atr: number | undefined;
}

interface CandleGroup {
  symbol: string;
  interval: string;
  marketType: MarketType;
  executions: TradeExecution[];
}

interface TrailedExecution {
  execution: TradeExecution;
  symbolOverride: SymbolTrailingStopOverride | undefined;
  walletConfig: AutoTradingConfig | undefined;
}

const readFibonacciProjection = ({ id, fibonacciProjection }: TradeExecution): FibonacciProjectionData | null => {
  if (!fibonacciProjection) return null;
  try {
    return JSON.parse(fibonacciProjection) as FibonacciProjectionData | null;
  } catch {
    logger.warn({ executionId: id }, 'Failed to parse Fibonacci projection data');
    return null;
  }
};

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

  private async openTrailingExecutions(): Promise<{ executions: TradeExecution[]; settings: TrailingSettings }> {
    const openExecutions = await db
      .select()
      .from(tradeExecutions)
      .where(eq(tradeExecutions.status, 'open'));
    const settings = await loadTrailingSettings(openExecutions);

    return { executions: this.executionsThatTrail(openExecutions, settings), settings };
  }

  async klineStreamsRead(): Promise<TrailingKlineStream[]> {
    const { executions, settings } = await this.openTrailingExecutions();
    if (executions.length === 0) return [];

    const walletRows = await db
      .select({ id: wallets.id, exchange: wallets.exchange })
      .from(wallets)
      .where(inArray(wallets.id, [...new Set(executions.map(e => e.walletId))]));
    const interactiveBrokersWallets = new Set(walletRows.filter(w => w.exchange === 'INTERACTIVE_BROKERS').map(w => w.id));

    const streams: TrailingKlineStream[] = [];
    for (const execution of executions) {
      const interval = this.resolveIndicatorInterval(execution, settings);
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

    const { executions: enabledExecutions, settings } = await this.openTrailingExecutions();

    if (enabledExecutions.length === 0) return updates;
    forgetMissingStopsNowInPlace(enabledExecutions);

    const executionGroups = this.groupExecutionsBySymbol(enabledExecutions);

    for (const [symbol, executions] of executionGroups) {
      try {
        const groupUpdates = await this.processSymbolGroup(symbol, executions, settings);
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

  private executionsThatTrail(executions: TradeExecution[], settings: TrailingSettings): TradeExecution[] {
    return executions.filter(execution => executionTrails({
      execution,
      symbolConfig: settings.symbolOverrideOf(execution),
      walletConfig: settings.configOf(execution),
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

  private resolveIndicatorInterval(execution: TradeExecution, settings: TrailingSettings): string {
    const override = settings.symbolOverrideOf(execution);
    const symbolInterval = override?.useIndividualConfig ? override.indicatorInterval : null;
    return symbolInterval
      ?? settings.configOf(execution)?.trailingStopIndicatorInterval
      ?? execution.entryInterval
      ?? INTERVAL_OF_TRADES_OPENED_BY_HAND;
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
    executions: TradeExecution[],
    settings: TrailingSettings
  ): Promise<TrailingStopUpdate[]> {
    const executionsByCandles = new Map<string, CandleGroup>();

    for (const execution of executions) {
      const interval = this.resolveIndicatorInterval(execution, settings);
      const marketType = execution.marketType === 'FUTURES' ? 'FUTURES' : 'SPOT';
      const candlesKey = `${marketType}:${interval}`;
      const group = executionsByCandles.get(candlesKey) ?? { symbol, interval, marketType, executions: [] };
      group.executions.push(execution);
      executionsByCandles.set(candlesKey, group);
    }

    const updates: TrailingStopUpdate[] = [];
    for (const group of executionsByCandles.values()) updates.push(...await this.trailCandleGroup(group, settings));
    return updates;
  }

  private async trailCandleGroup(group: CandleGroup, settings: TrailingSettings): Promise<TrailingStopUpdate[]> {
    const { symbol, executions } = group;
    const reading = await this.readMarket(group);
    if (!reading) return [];

    const symbolOverrides = [...new Set(executions.map(e => e.walletId))]
      .map(walletId => settings.symbolOverrideOf({ walletId, symbol }))
      .filter(override => override !== undefined);
    const overridesInForce = await Promise.all(symbolOverrides.map(withPlacementsInForce));
    const symbolOverrideByWallet = new Map(overridesInForce.map(override => [override.walletId, override]));

    const updates: TrailingStopUpdate[] = [];
    for (const execution of executions) {
      const symbolOverride = symbolOverrideByWallet.get(execution.walletId);
      const update = await this.trailExecution({ execution, symbolOverride, walletConfig: settings.configOf(execution) }, reading);
      if (update) updates.push(update);
    }
    return updates;
  }

  private async readMarket({ symbol, interval, marketType, executions }: CandleGroup): Promise<TrailingReading | null> {
    const storedKlines = await db.query.klines.findMany({
      where: and(
        eq(klines.symbol, symbol),
        eq(klines.interval, interval),
        eq(klines.marketType, marketType)
      ),
      orderBy: [desc(klines.openTime)],
      limit: TRAILING_STOP_KLINES_READ,
    });

    if (storedKlines.length < MIN_KLINES_TO_TRAIL) {
      this.warnOnceAboutMissingKlines(executions, { symbol, interval, marketType, storedKlines: storedKlines.length });
      return null;
    }

    const orderedKlines = mapDbKlinesReversed(storedKlines);
    const currentPrice = await this.getCurrentPrice(symbol, marketType);
    const { swingPoints } = calculateSwingPoints(orderedKlines, this.config.swingLookback);
    return { currentPrice, swingPoints, klines: orderedKlines, atr: await this.readAtr(orderedKlines) };
  }

  private async readAtr(orderedKlines: Kline[]): Promise<number | undefined> {
    if (!this.config.useATRMultiplier) return undefined;
    const atrValues = await new PineIndicatorService().compute('atr', orderedKlines, { period: 14 });
    return atrValues.at(-1) ?? undefined;
  }

  private async trailExecution({ execution, symbolOverride, walletConfig }: TrailedExecution, reading: TrailingReading): Promise<TrailingStopUpdate | null> {
    const { currentPrice, atr } = reading;
    if (await isHeldByManualActivation({ execution, symbolOverride, walletConfig, currentPrice })) return null;

    const fibonacciProjection = readFibonacciProjection(execution);
    const resolved = resolveTrailingStopConfig(execution.side, symbolOverride ?? null, walletConfig ?? null, this.config);
    const adaptiveSource = isOpenedByHand(execution) ? this.config : resolved;
    const executionConfig: TrailingStopOptimizationConfig = {
      ...resolved,
      ...resolveTrailingDistances({
        isAdaptive: adaptiveSource.useVolatilityBasedThresholds === true,
        atr,
        price: currentPrice,
        fixed: this.config,
      }),
      useFibonacciThresholds: hasFibonacciLevels(fibonacciProjection),
    };

    const candidate = computeTrailingCandidate(execution, reading, executionConfig, fibonacciProjection);
    if (!candidate) return null;

    const { oldStopLoss } = candidate;
    const move = { update: candidate, resolved, currentStopLoss: oldStopLoss, currentPrice, atr };
    const newStopLoss = isOpenedByHand(execution)
      ? this.stopOfATradeOpenedByHand(execution, move)
      : this.stopOfAnAutomaticTrade(execution, move);
    if (newStopLoss === null) return null;

    logger.info({
      executionId: execution.id,
      symbol: execution.symbol,
      side: execution.side,
      entryPrice: parseFloat(execution.entryPrice),
      currentPrice,
      profitPercent: formatProfitPercent(execution, currentPrice),
      oldStopLoss,
      newStopLoss,
      reason: candidate.reason,
      isFirstActivation: candidate.isFirstActivation,
    }, 'Trailing stop updated');

    const applied = await this.applyStopLossUpdate(execution, newStopLoss, oldStopLoss, candidate.isFirstActivation, candidate.currentExtremePrice);
    return applied ? { ...candidate, newStopLoss } : null;
  }

  private stopOfAnAutomaticTrade(execution: TradeExecution, { update, resolved, currentStopLoss, currentPrice, atr }: ComputedMove): number | null {
    return placeTrailingStop({
      side: execution.side,
      entryPrice: parseFloat(execution.entryPrice),
      candidateStop: update.newStopLoss,
      currentStop: currentStopLoss,
      currentPrice,
      offset: resolveTrailingOffset({
        configuredOffset: resolved.trailingStopOffsetPercent ?? 0,
        distanceMode: resolved.trailingDistanceMode,
        atr,
        price: currentPrice,
      }),
      fees: { marketType: execution.marketType ?? 'FUTURES', useBnbDiscount: this.config.useBnbDiscount },
    });
  }

  private stopOfATradeOpenedByHand(execution: TradeExecution, { update, resolved, currentStopLoss, currentPrice, atr }: ComputedMove): number | null {
    const isLong = execution.side === 'LONG';
    const followsVolatility = resolved.trailingDistanceMode === 'auto' && atr && atr > 0 && currentPrice > 0;
    const offset = followsVolatility
      ? calculateAutoStopOffset(atr / currentPrice)
      : resolved.trailingStopOffsetPercent ?? 0;
    const factor = isLong ? 1 - offset : 1 + offset;
    const newStopLoss = offset > 0 ? update.newStopLoss * factor : update.newStopLoss;

    return shouldUpdateStopLoss(newStopLoss, currentStopLoss, isLong) ? newStopLoss : null;
  }

}

export const trailingStopService = new TrailingStopService();
