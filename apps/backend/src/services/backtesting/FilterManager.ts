import { calculateMaxDailyLoss, cooldownEndsAt, hasReachedDailyLoss, hasReachedMaxPositions, isCoolingDown } from '@marketmind/risk';
import { getNextOpenTime, type PositionSide, type TimeInterval } from '@marketmind/types';
import { isDirectionAllowed } from '../../utils/trading-validation';
import { MAX_INDICATOR_KLINES } from '../pine/latest-indicators';
import {
  createFilterStatsInit,
  evaluateEntryFilters,
  type EntryFilterCheck,
  type EntryFilterConfig,
  type EntryFilterInput,
} from '../filters';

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

const NO_SKIPS = {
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
};

export type FilterStats = typeof NO_SKIPS & Record<string, number>;

const cooldownKeyOf = (setupType: string, symbol: string, interval: string): string => `${setupType}-${symbol}-${interval}`;

export class FilterManager {
  private closeTimes = new Map<string, number[]>();
  private dailyPnl = 0;
  private currentDay = '';
  private dailyLossLimitReached = false;
  private filtersNotApplied = new Set<string>();

  public readonly stats: FilterStats = { ...createFilterStatsInit(), ...NO_SKIPS };

  constructor(private readonly config: FilterConfig) {}

  async checkEntryFilters({ klines, setupIndex, tradesCount, ...entry }: BacktestEntry): Promise<boolean> {
    const { passed, checks, rejection } = await evaluateEntryFilters({
      ...entry,
      config: this.config,
      klines: klines.slice(Math.max(0, setupIndex + 1 - MAX_INDICATOR_KLINES), setupIndex + 1),
    });

    for (const check of checks) this.logNotApplicableOnce(check);
    if (!rejection) return passed;

    this.stats[rejection.statsKey] = (this.stats[rejection.statsKey] ?? 0) + 1;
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

  checkMaxPositions(openPositions: { exitTime: number }[], setupTime: number): boolean {
    const { maxConcurrentPositions = 10 } = this.config;
    const activePositions = openPositions.filter(({ exitTime }) => exitTime > setupTime).length;
    const isFull = hasReachedMaxPositions({ openPositions: activePositions, maxConcurrentPositions });
    if (isFull) this.stats.skippedMaxPositions++;
    return !isFull;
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
    const cooldownKey = cooldownKeyOf(setupType, symbol, interval);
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
    const cooldownKey = cooldownKeyOf(setupType, symbol, interval);
    this.closeTimes.set(cooldownKey, [...(this.closeTimes.get(cooldownKey) ?? []), closedAt]);
  }

  checkDirection(setupDirection: PositionSide): boolean {
    const { directionMode, onlyLong } = this.config;
    if (directionMode) return isDirectionAllowed(directionMode, setupDirection);
    return !onlyLong || setupDirection !== 'SHORT';
  }

  checkMaxExposure(currentExposure: number, positionValue: number, equity: number): boolean {
    const isWithinLimit = (currentExposure + positionValue) / equity <= (this.config.maxTotalExposure ?? 1);
    if (!isWithinLimit) this.stats.skippedMaxExposure++;
    return isWithinLimit;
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

  getSkipStats(): FilterStats {
    return { ...this.stats };
  }

  getTotalSkipped(): number {
    return Object.values(this.stats).reduce((sum, count) => sum + count, 0);
  }
}
