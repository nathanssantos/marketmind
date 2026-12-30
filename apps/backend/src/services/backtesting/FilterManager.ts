import { calculateMaxDailyLoss, cooldownEndsAt, hasReachedDailyLoss, hasReachedMaxPositions, isCoolingDown } from '@marketmind/risk';
import { calculateFVG } from '../../lib/indicators';
import { getNextOpenTime, type Kline, type PositionSide, type TimeInterval, type TradingSetup } from '@marketmind/types';
import { PineIndicatorService } from '../pine/PineIndicatorService';
import { isDirectionAllowed } from '../../utils/trading-validation';
import { MAX_INDICATOR_KLINES } from '../pine/latest-indicators';
import {
  createFilterStatsInit,
  evaluateEntryFilters,
  type EntryFilterCheck,
  type EntryFilterConfig,
  type EntryFilterInput,
} from '../../utils/filters';

const SIGNALS_LOGGED = 3;

export interface FilterConfig extends EntryFilterConfig {
  trendFilterPeriod?: number;
  useCooldown?: boolean;
  cooldownMinutes?: number;
  dailyLossLimit?: number;
  maxConcurrentPositions?: number;
  maxTotalExposure?: number;
  maxPositionsPerStrategy?: number;
  useFvgFilter?: boolean;
  fvgFilterProximityPercent?: number;
}

export interface BacktestEntry extends Omit<EntryFilterInput, 'config'> {
  setupIndex: number;
  tradesCount: number;
}

export interface FilterStats {
  skippedKlineNotFound: number;
  skippedTrend: number;
  skippedMinNotional: number;
  skippedMinProfit: number;
  skippedMaxPositions: number;
  skippedMaxExposure: number;
  skippedCooldown: number;
  skippedDailyLossLimit: number;
  skippedVolatility: number;
  skippedRiskReward: number;
  skippedLimitExpired: number;
  skippedStochastic: number;
  skippedStochasticRecovery: number;
  skippedStochasticHtf: number;
  skippedStochasticRecoveryHtf: number;
  skippedMomentumTiming: number;
  skippedAdx: number;
  skippedMtf: number;
  skippedBtcCorrelation: number;
  skippedMarketRegime: number;
  skippedVolume: number;
  skippedFunding: number;
  skippedConfluence: number;
  skippedPositionConflict: number;
  skippedPyramid: number;
  pyramidEntries: number;
  skippedChoppiness: number;
  skippedSession: number;
  skippedBollingerSqueeze: number;
  skippedVwap: number;
  skippedSupertrend: number;
  skippedFvg: number;
}

export interface FilterContext {
  setup: TradingSetup;
  klines: Kline[];
  entryPrice: number;
  equity: number;
  openPositions: Array<{ exitTime: number; positionValue: number }>;
  tradesCount: number;
  emaTrend?: number[];
  strategyOnlyWithTrend?: boolean;
  configExplicitlyDisablesTrend?: boolean;
}

export class FilterManager {
  private config: FilterConfig;
  private closeTimes: Map<string, number[]> = new Map();
  private dailyPnl = 0;
  private currentDay = '';
  private dailyLossLimitReached = false;
  private filtersNotApplied = new Set<string>();
  private emaTrend: number[] = [];
  private openPositionsBySymbol: Map<string, PositionSide> = new Map();
  private positionsPerStrategy: Map<string, number> = new Map();
  private pineService = new PineIndicatorService();

  public stats: FilterStats = {
    ...createFilterStatsInit(),
    skippedKlineNotFound: 0,
    skippedTrend: 0,
    skippedMinNotional: 0,
    skippedMinProfit: 0,
    skippedMaxPositions: 0,
    skippedMaxExposure: 0,
    skippedCooldown: 0,
    skippedDailyLossLimit: 0,
    skippedVolatility: 0,
    skippedRiskReward: 0,
    skippedLimitExpired: 0,
    skippedPositionConflict: 0,
    skippedPyramid: 0,
    pyramidEntries: 0,
    skippedFvg: 0,
  } as FilterStats;

  constructor(config: FilterConfig) {
    this.config = config;
  }

  async checkEntryFilters({ klines, setupIndex, tradesCount, ...entry }: BacktestEntry): Promise<boolean> {
    const { passed, checks, rejection } = await evaluateEntryFilters({
      ...entry,
      config: this.config,
      klines: klines.slice(Math.max(0, setupIndex + 1 - MAX_INDICATOR_KLINES), setupIndex + 1),
    });

    for (const check of checks) this.logNotApplicableOnce(check);
    if (!rejection) return passed;

    const counters = this.stats as unknown as Record<string, number>;
    counters[rejection.statsKey] = (counters[rejection.statsKey] ?? 0) + 1;
    if (tradesCount < SIGNALS_LOGGED) {
      console.log(`[FilterManager] ${rejection.displayName} filter blocked ${entry.direction} - ${rejection.reason}`);
    }
    return false;
  }

  private logNotApplicableOnce({ id, displayName, status, reason }: EntryFilterCheck): void {
    if (status !== 'notApplicable' || this.filtersNotApplied.has(id)) return;
    this.filtersNotApplied.add(id);
    console.log(`[FilterManager] ${displayName} filter ${reason}`);
  }

  async initialize(klines: Kline[], _startDate: string, _endDate: string, _symbol: string): Promise<void> {
    const trendPeriod = this.config.trendFilterPeriod ?? 21;
    const emaResult = await this.pineService.compute('ema', klines, { period: trendPeriod });
    this.emaTrend = emaResult.map(v => v ?? 0);
  }

  setEmaTrend(emaTrend: number[]): void {
    this.emaTrend = emaTrend;
  }

  getEmaTrend(): number[] {
    return this.emaTrend;
  }

  checkMaxPositions(openPositions: Array<{ exitTime: number }>, setupTime: number): boolean {
    const MAX_CONCURRENT = this.config.maxConcurrentPositions ?? 10;
    const activePositions = openPositions.filter(p => p.exitTime > setupTime);
    if (hasReachedMaxPositions({ openPositions: activePositions.length, maxConcurrentPositions: MAX_CONCURRENT })) {
      this.stats.skippedMaxPositions++;
      return false;
    }
    return true;
  }

  checkDailyLossLimit(setupTime: number, newTrade: { risk: number; initialCapital: number } | null = null): boolean {
    if (!this.config.dailyLossLimit) return true;

    const setupDate = new Date(setupTime);
    const setupDay = setupDate.toISOString().slice(0, 10);

    if (setupDay !== this.currentDay) {
      this.currentDay = setupDay;
      this.dailyPnl = 0;
      this.dailyLossLimitReached = false;
    }

    const wouldPassLimit = newTrade !== null && hasReachedDailyLoss({
      dailyPnl: this.dailyPnl,
      maxDailyLoss: calculateMaxDailyLoss(newTrade.initialCapital, this.config.dailyLossLimit),
      newTradeRisk: newTrade.risk,
    });

    if (this.dailyLossLimitReached || wouldPassLimit) {
      this.stats.skippedDailyLossLimit++;
      return false;
    }

    return true;
  }

  updateDailyPnl(pnl: number, initialCapital: number): void {
    if (!this.config.dailyLossLimit) return;

    this.dailyPnl += pnl;
    const maxDailyLoss = calculateMaxDailyLoss(initialCapital, this.config.dailyLossLimit);

    if (hasReachedDailyLoss({ dailyPnl: this.dailyPnl, maxDailyLoss })) {
      this.dailyLossLimitReached = true;
      console.log(`[FilterManager] Daily loss limit reached on ${this.currentDay}: ${this.dailyPnl.toFixed(2)} <= -${maxDailyLoss.toFixed(2)}`);
    }
  }

  checkCooldown(setupType: string, symbol: string, interval: string, setupTime: number): boolean {
    if (!this.config.useCooldown) return true;

    const candle = interval as TimeInterval;
    const { cooldownMinutes } = this.config;
    const cooldownKey = `${setupType}-${symbol}-${interval}`;
    const now = getNextOpenTime(setupTime, candle);
    const closeTimes = (this.closeTimes.get(cooldownKey) ?? [])
      .filter((startedAt) => cooldownEndsAt({ startedAt, interval: candle, cooldownMinutes }) > now);
    this.closeTimes.set(cooldownKey, closeTimes);
    if (!closeTimes.some((startedAt) => isCoolingDown({ startedAt, now, interval: candle, cooldownMinutes }))) return true;

    this.stats.skippedCooldown++;
    return false;
  }

  startCooldown(setupType: string, symbol: string, interval: string, closedAt: number): void {
    if (!this.config.useCooldown) return;
    const cooldownKey = `${setupType}-${symbol}-${interval}`;
    this.closeTimes.set(cooldownKey, [...(this.closeTimes.get(cooldownKey) ?? []), closedAt]);
  }

  checkDirection(setupDirection: string): boolean {
    if (this.config.directionMode) return isDirectionAllowed(this.config.directionMode, setupDirection as PositionSide);
    if (this.config.onlyLong && setupDirection === 'SHORT') return false;
    return true;
  }

  checkMaxExposure(
    currentExposure: number,
    positionValue: number,
    equity: number
  ): boolean {
    const MAX_TOTAL_EXPOSURE = this.config.maxTotalExposure ?? 1.0;
    const totalExposure = (currentExposure + positionValue) / equity;

    if (totalExposure > MAX_TOTAL_EXPOSURE) {
      this.stats.skippedMaxExposure++;
      return false;
    }

    return true;
  }

  incrementKlineNotFound(): void {
    this.stats.skippedKlineNotFound++;
  }

  incrementMinNotional(): void {
    this.stats.skippedMinNotional++;
  }

  incrementMinProfit(): void {
    this.stats.skippedMinProfit++;
  }

  incrementRiskReward(): void {
    this.stats.skippedRiskReward++;
  }

  incrementLimitExpired(): void {
    this.stats.skippedLimitExpired++;
  }

  checkFvgFilter(
    klines: Kline[],
    setupIndex: number,
    entryPrice: number,
    direction: PositionSide,
    tradesCount: number
  ): boolean {
    if (!this.config.useFvgFilter) return true;
    if (setupIndex < 3) return true;

    const proximityPercent = this.config.fvgFilterProximityPercent ?? 0.5;
    const fvgKlines = klines.slice(0, setupIndex + 1);
    const { gaps } = calculateFVG(fvgKlines);

    const relevantType = direction === 'LONG' ? 'bullish' : 'bearish';
    const unfilledGaps = gaps.filter(g => g.type === relevantType && !g.filled && g.index < setupIndex);

    if (unfilledGaps.length === 0) {
      this.stats.skippedFvg++;
      return false;
    }

    const proximityFactor = proximityPercent / 100;
    const prevCandle = klines[setupIndex - 1];
    const prevHigh = prevCandle ? parseFloat(prevCandle.high) : entryPrice;
    const prevLow = prevCandle ? parseFloat(prevCandle.low) : entryPrice;

    const nearGap = unfilledGaps.some(gap => {
      const zoneLow = gap.low * (1 - proximityFactor);
      const zoneHigh = gap.high * (1 + proximityFactor);
      const entryNear = entryPrice >= zoneLow && entryPrice <= zoneHigh;
      const prevCandleTouched = prevHigh >= gap.low && prevLow <= gap.high;
      return entryNear || prevCandleTouched;
    });

    if (!nearGap) {
      this.stats.skippedFvg++;
      if (tradesCount < 3) {
        console.log(`[FilterManager] FVG filter blocked ${direction} trade at price ${entryPrice} - not near any unfilled FVG zone`);
      }
      return false;
    }

    return true;
  }

  getSkipStats(): FilterStats {
    return { ...this.stats };
  }

  getTotalSkipped(): number {
    return Object.values(this.stats).reduce((sum, val) => sum + val, 0);
  }

  checkPositionConflict(
    symbol: string,
    direction: PositionSide,
    tradesCount: number
  ): boolean {
    const existingDirection = this.openPositionsBySymbol.get(symbol);

    if (existingDirection && existingDirection !== direction) {
      this.stats.skippedPositionConflict++;
      if (tradesCount < 3) {
        console.warn(`[FilterManager] Position conflict - ${symbol} has ${existingDirection} position, cannot open ${direction}`);
      }
      return false;
    }
    return true;
  }

  updatePositionTracking(symbol: string, direction: PositionSide, isOpen: boolean): void {
    if (isOpen) {
      this.openPositionsBySymbol.set(symbol, direction);
    } else {
      this.openPositionsBySymbol.delete(symbol);
    }
  }

  checkStrategyPositionLimit(
    setupType: string,
    maxPerStrategy: number | undefined,
    tradesCount: number
  ): boolean {
    if (!maxPerStrategy) return true;

    const current = this.positionsPerStrategy.get(setupType) ?? 0;
    if (current >= maxPerStrategy) {
      this.stats.skippedMaxPositions++;
      if (tradesCount < 3) {
        console.warn(`[FilterManager] Strategy ${setupType} at max positions (${current}/${maxPerStrategy})`);
      }
      return false;
    }
    return true;
  }

  updateStrategyPositionCount(setupType: string, delta: number): void {
    const current = this.positionsPerStrategy.get(setupType) ?? 0;
    this.positionsPerStrategy.set(setupType, Math.max(0, current + delta));
  }

  incrementPyramidSkipped(): void {
    this.stats.skippedPyramid++;
  }

  incrementPyramidEntries(): void {
    this.stats.pyramidEntries++;
  }

}
