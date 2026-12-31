import { calculatePositionSize } from '@marketmind/risk';
import {
  calculateTotalFees,
  FILTER_DEFAULTS,
  type BacktestEquityPoint,
  type BacktestTrade,
  type ConflictStats,
  type Kline,
  type MarketType,
  type MultiWatcherBacktestConfig,
  type MultiWatcherBacktestResult,
  type TimelineEvent,
  type TradingSetup,
  type WatcherConfig,
  type WatcherStats,
} from '@marketmind/types';
import { BACKTEST_DEFAULTS, BACKTEST_ENGINE } from '../../constants';
import { generateEntityId } from '../../utils/id';
import { FILTER_REGISTRY } from '../filters';
import { applyFilterDefaults } from '../filters/filter-registry';
import type { PineStrategy } from '../pine/types';
import { SetupDetectionService } from '../setup-detection/SetupDetectionService';
import { loadCandles, loadRequiredTimeframes, type BacktestSeries, type CandlesByTimeframe } from './backtest-candles';
import { loadBacktestStrategies } from './backtest-strategies';
import { EntryFilterCandles } from './entry-filter-candles';
import { FilterManager } from './FilterManager';
import { calculateBacktestMetrics } from './metrics-calculator';
import { SharedPortfolioManager, type SharedPosition } from './SharedPortfolioManager';

const LEVEL_TOLERANCE = 0.001;
const MIN_EVENTS_BETWEEN_LOGS = 1000;
const LOGS_PER_RUN = 10;
const MAX_POSITION_SIZE_PERCENT = 10;
const DAILY_LOSS_LIMIT_PERCENT = 5;
const CONFLICT_CHECKS = ['oppositeDirection', 'watcherLimit'];

interface WatcherState {
  config: WatcherConfig;
  marketType: MarketType;
  klines: Kline[];
  indexByOpenTime: Map<number, number>;
  setups: TradingSetup[];
  stats: WatcherStats;
  filterManager: FilterManager;
}

interface SetupEvent {
  watcher: WatcherState;
  setup: TradingSetup;
  klineIndex: number;
  signalClosedAt: number;
}

interface Exit {
  price: number;
  time: number;
  reason: Extract<BacktestTrade['exitReason'], 'STOP_LOSS' | 'TAKE_PROFIT' | 'END_OF_PERIOD'>;
}

interface PositionExit {
  watcher: WatcherState;
  position: SharedPosition;
  exit: Exit;
}

type ClosedTrade = BacktestTrade & Required<Pick<BacktestTrade, 'pnl' | 'netPnl' | 'pnlPercent'>>;

interface Drawdown {
  amount: number;
  percent: number;
}

const watcherIdOf = (symbol: string, interval: string): string => `${symbol}-${interval}`;

const emptyStatsOf = ({ symbol, interval }: WatcherConfig): WatcherStats => ({
  symbol,
  interval,
  totalSetups: 0,
  tradesExecuted: 0,
  tradesSkipped: 0,
  skippedReasons: {},
  pnl: 0,
  winRate: 0,
  winningTrades: 0,
  losingTrades: 0,
});

const addSkips = ({ skippedReasons }: WatcherStats, reason: string, count = 1): void => {
  skippedReasons[reason] = (skippedReasons[reason] ?? 0) + count;
};

const exitOf = ({ side, stopLoss, takeProfit }: SharedPosition, kline: Kline): Exit | null => {
  const isLong = side === 'LONG';
  const high = parseFloat(kline.high);
  const low = parseFloat(kline.low);
  if (stopLoss && (isLong ? low <= stopLoss : high >= stopLoss)) return { price: stopLoss, time: kline.closeTime, reason: 'STOP_LOSS' };
  if (takeProfit && (isLong ? high >= takeProfit : low <= takeProfit)) return { price: takeProfit, time: kline.closeTime, reason: 'TAKE_PROFIT' };
  return null;
};

export class MultiWatcherBacktestEngine {
  private readonly config: MultiWatcherBacktestConfig;
  private readonly portfolio: SharedPortfolioManager;
  private readonly entryFilterCandles: EntryFilterCandles;
  private readonly watchers = new Map<string, WatcherState>();
  private readonly higherTimeframes = new Map<string, CandlesByTimeframe>();
  private readonly timeline: TimelineEvent[] = [];
  private readonly conflictStats: ConflictStats = { totalConflicts: 0, resolvedBy: {}, conflictsPerWatcher: {} };
  private readonly equityCurve: BacktestEquityPoint[];
  private readonly deepestDrawdown: Drawdown = { amount: 0, percent: 0 };

  constructor(config: MultiWatcherBacktestConfig) {
    this.config = applyFilterDefaults(config, FILTER_DEFAULTS);
    this.entryFilterCandles = new EntryFilterCandles(this.config);
    this.portfolio = new SharedPortfolioManager({
      initialCapital: this.config.initialCapital,
      positionSizePercent: this.config.positionSizePercent ?? BACKTEST_DEFAULTS.POSITION_SIZE_PERCENT,
      maxPositionSizePercent: MAX_POSITION_SIZE_PERCENT,
      maxConcurrentPositions: this.config.maxConcurrentPositions ?? this.config.watchers.length,
      dailyLossLimitPercent: DAILY_LOSS_LIMIT_PERCENT,
      cooldownMinutes: this.config.cooldownMinutes,
      minRiskRewardRatio: this.config.minRiskRewardRatio ?? BACKTEST_DEFAULTS.MIN_RISK_REWARD_RATIO,
    });
    this.equityCurve = [{ time: this.config.startDate, equity: this.config.initialCapital, drawdown: 0, drawdownPercent: 0 }];
  }

  async run(): Promise<MultiWatcherBacktestResult> {
    const { startDate, endDate, initialCapital, watchers } = this.config;
    const startedAt = Date.now();
    console.log(`[MultiWatcherBacktest] Starting backtest of ${watchers.length} watchers from ${startDate} to ${endDate}`);

    await this.initializeWatchers();
    const events = this.setupEventsByTime();
    console.log('[MultiWatcherBacktest] Unified timeline events:', events.length);

    await this.simulate(events);
    this.closePositionsReachedBy(Infinity);
    this.closeRemainingPositions();

    const trades = this.closedTrades();
    const metrics = calculateBacktestMetrics(trades, initialCapital, this.deepestDrawdown.amount, this.deepestDrawdown.percent);

    const endedAt = Date.now();
    console.log('[MultiWatcherBacktest] Completed in', endedAt - startedAt, 'ms');
    console.log('[MultiWatcherBacktest] Total trades:', trades.length);
    console.log('[MultiWatcherBacktest] Final equity:', this.portfolio.getEquity().toFixed(2));

    return {
      id: generateEntityId(),
      config: this.config,
      trades,
      metrics,
      equityCurve: this.equityCurve,
      startTime: new Date(startedAt).toISOString(),
      endTime: new Date(endedAt).toISOString(),
      duration: endedAt - startedAt,
      status: 'COMPLETED',
      watcherStats: this.watcherStats(),
      timeline: this.timeline,
      conflictStats: this.conflictStats,
    };
  }

  private async initializeWatchers(): Promise<void> {
    const strategies = await loadBacktestStrategies(this.config);

    for (const config of this.config.watchers) {
      const watcherId = watcherIdOf(config.symbol, config.interval);
      const marketType = config.marketType ?? 'FUTURES';
      const series: BacktestSeries = { symbol: config.symbol, interval: config.interval, marketType, period: this.config };
      const setupTypes = config.setupTypes ?? this.config.setupTypes ?? [];

      const klines = await loadCandles(series);
      const setups = await this.detectSetups(series, klines, strategies.filter(({ metadata }) => setupTypes.includes(metadata.id)));
      console.log(`[MultiWatcherBacktest] ${watcherId}: ${klines.length} klines, ${setups.length} setups`);

      this.watchers.set(watcherId, {
        config,
        marketType,
        klines,
        indexByOpenTime: new Map(klines.map(({ openTime }, index) => [openTime, index])),
        setups,
        stats: emptyStatsOf(config),
        filterManager: new FilterManager(this.config),
      });
    }
  }

  private async detectSetups(series: BacktestSeries, klines: Kline[], strategies: PineStrategy[]): Promise<TradingSetup[]> {
    if (strategies.length === 0) return [];

    const loaded: CandlesByTimeframe = this.higherTimeframes.get(series.symbol) ?? new Map<string, Kline[]>();
    this.higherTimeframes.set(series.symbol, loaded);
    const detection = new SetupDetectionService({
      strategyParams: this.config.strategyParams,
      minConfidence: this.config.minConfidence,
      minRiskReward: this.config.minRiskRewardRatio,
      primaryTimeframe: series.interval,
      secondaryKlines: await loadRequiredTimeframes(strategies, series, loaded),
    });
    for (const strategy of strategies) detection.loadPineStrategy(strategy);

    const setups = await detection.detectSetupsInRange(klines, BACKTEST_ENGINE.EMA200_WARMUP_BARS, klines.length - 1);
    const startsAt = new Date(this.config.startDate).getTime();
    return setups.filter(({ openTime }) => openTime >= startsAt);
  }

  private setupEventsByTime(): SetupEvent[] {
    return Array.from(this.watchers.values())
      .flatMap((watcher) => watcher.setups.map((setup): SetupEvent => {
        const klineIndex = watcher.indexByOpenTime.get(setup.openTime) ?? -1;
        return { watcher, setup, klineIndex, signalClosedAt: watcher.klines[klineIndex]?.closeTime ?? setup.openTime };
      }))
      .sort((a, b) => a.signalClosedAt - b.signalClosedAt);
  }

  private async simulate(events: SetupEvent[]): Promise<void> {
    const eventsBetweenLogs = Math.max(MIN_EVENTS_BETWEEN_LOGS, Math.floor(events.length / LOGS_PER_RUN));

    for (const [index, event] of events.entries()) {
      await this.simulateSetup(event);

      const processed = index + 1;
      if (processed % eventsBetweenLogs === 0) {
        console.log(`[MultiWatcherBacktest] Progress: ${((processed / events.length) * 100).toFixed(0)}% (${processed}/${events.length} events)`);
      }
    }
  }

  private async simulateSetup({ watcher, setup, klineIndex, signalClosedAt }: SetupEvent): Promise<void> {
    const { config: { symbol, interval }, stats } = watcher;
    const { type: setupType, direction, entryPrice, confidence, openTime } = setup;
    stats.totalSetups++;
    this.addToTimeline('setup', symbol, interval, openTime, { setupType, direction, entryPrice, confidence });

    this.closePositionsReachedBy(signalClosedAt);

    if (!await this.passesEntryFilters(watcher, setup, klineIndex)) {
      stats.tradesSkipped++;
      addSkips(stats, 'indicatorFilter');
      return;
    }

    const { exposurePerWatcher } = this.portfolio.calculateExposureForNewPosition();
    const { quantity, positionValue } = calculatePositionSize(this.portfolio.getEquity(), entryPrice, exposurePerWatcher);
    const { passed, failedCheck } = this.portfolio.runAllFilters(setup, symbol, interval, openTime, positionValue);
    if (!passed) {
      stats.tradesSkipped++;
      addSkips(stats, failedCheck ?? 'unknown');
      if (failedCheck && CONFLICT_CHECKS.includes(failedCheck)) this.countConflict(watcherIdOf(symbol, interval), failedCheck);
      return;
    }

    const takeProfit = this.fibonacciTargetOf(setup) ?? setup.takeProfit;
    const position = this.portfolio.openPosition({ ...setup, takeProfit }, symbol, interval, quantity, openTime);
    stats.tradesExecuted++;
    this.addToTimeline('entry', symbol, interval, openTime, { positionId: position.id, setupType, direction, entryPrice, quantity, positionValue });
  }

  private countConflict(watcherId: string, failedCheck: string): void {
    const { resolvedBy, conflictsPerWatcher } = this.conflictStats;
    this.conflictStats.totalConflicts++;
    resolvedBy[failedCheck] = (resolvedBy[failedCheck] ?? 0) + 1;
    conflictsPerWatcher[watcherId] = (conflictsPerWatcher[watcherId] ?? 0) + 1;
  }

  private passesEntryFilters({ config, klines, marketType, filterManager, stats }: WatcherState, setup: TradingSetup, setupIndex: number): Promise<boolean> {
    const { symbol, interval } = config;
    return filterManager.checkEntryFilters({
      klines,
      setupIndex,
      direction: setup.direction,
      setupType: setup.type,
      symbol,
      interval,
      marketType,
      exchange: this.config.exchange,
      sources: this.entryFilterCandles.sourcesFor({ symbol, interval, marketType }),
      tradesCount: stats.tradesExecuted,
    });
  }

  private fibonacciTargetOf({ fibonacciProjection, direction, entryPrice }: TradingSetup): number | undefined {
    if (this.config.tpCalculationMode !== 'fibonacci' || !fibonacciProjection) return undefined;

    const targetLevel = this.config.fibonacciTpLevel ?? fibonacciProjection.primaryLevel;
    const price = fibonacciProjection.levels.find(({ level }) => Math.abs(level - targetLevel) < LEVEL_TOLERANCE)?.price;
    if (price === undefined) return undefined;

    const isAhead = direction === 'LONG' ? price > entryPrice : price < entryPrice;
    return isAhead ? price : undefined;
  }

  private closePositionsReachedBy(time: number): void {
    this.closeAll(({ klines, indexByOpenTime }, position) => {
      const entryIndex = indexByOpenTime.get(position.entryTime);
      if (entryIndex === undefined) return null;
      for (const kline of klines.slice(entryIndex + 1)) {
        if (kline.closeTime > time) return null;
        const exit = exitOf(position, kline);
        if (exit) return exit;
      }
      return null;
    });
  }

  private closeRemainingPositions(): void {
    this.closeAll(({ klines }) => {
      const lastKline = klines.at(-1);
      return lastKline ? { price: parseFloat(lastKline.close), time: lastKline.closeTime, reason: 'END_OF_PERIOD' } : null;
    });
  }

  private closeAll(exitFor: (watcher: WatcherState, position: SharedPosition) => Exit | null): void {
    const exits = this.portfolio.getOpenPositions().flatMap((position): PositionExit[] => {
      const watcher = this.watchers.get(watcherIdOf(position.watcherSymbol, position.watcherInterval));
      const exit = watcher ? exitFor(watcher, position) : null;
      return watcher && exit ? [{ watcher, position, exit }] : [];
    });
    exits.sort((a, b) => a.exit.time - b.exit.time);
    for (const { watcher, position, exit } of exits) this.closePosition(watcher, position, exit);
  }

  private closePosition({ config, stats }: WatcherState, position: SharedPosition, exit: Exit): void {
    const { totalFees } = calculateTotalFees(position.positionValue, exit.price * position.quantity, {
      marketType: this.config.marketType ?? 'FUTURES',
      useBnbDiscount: this.config.useBnbDiscount,
      vipLevel: this.config.vipLevel ?? 0,
    });
    const trade = this.portfolio.closePosition(position.id, exit.price, exit.time, exit.reason, totalFees);
    if (!trade) return;
    this.recordEquity(exit.time);

    const { pnl, netPnl } = trade;
    stats.pnl += netPnl;
    if (netPnl > 0) stats.winningTrades++;
    else stats.losingTrades++;
    stats.winRate = (stats.winningTrades / (stats.winningTrades + stats.losingTrades)) * 100;
    this.addToTimeline('exit', config.symbol, config.interval, exit.time, {
      positionId: position.id,
      exitPrice: exit.price,
      exitReason: exit.reason,
      pnl,
      netPnl,
    });
  }

  private recordEquity(time: number): void {
    const drawdown = this.portfolio.getMaxDrawdown();
    const drawdownPercent = this.portfolio.getMaxDrawdownPercent();
    this.equityCurve.push({ time: new Date(time).toISOString(), equity: this.portfolio.getEquity(), drawdown, drawdownPercent });
    if (drawdown > this.deepestDrawdown.amount) Object.assign(this.deepestDrawdown, { amount: drawdown, percent: drawdownPercent });
  }

  private addToTimeline(type: TimelineEvent['type'], watcherSymbol: string, watcherInterval: string, timestamp: number, details: TimelineEvent['details']): void {
    this.timeline.push({ timestamp, type, watcherSymbol, watcherInterval, details });
  }

  private watcherStats(): WatcherStats[] {
    return Array.from(this.watchers.values(), ({ stats, filterManager }) => {
      const skips = filterManager.getSkipStats();
      for (const { id, statsKey } of FILTER_REGISTRY) {
        const count = skips[statsKey] ?? 0;
        if (count > 0) addSkips(stats, id, count);
      }
      return stats;
    });
  }

  private closedTrades(): ClosedTrade[] {
    return this.portfolio.getClosedTrades().map(({ position, ...trade }) => ({
      id: position.id,
      setupId: position.id,
      setupType: position.setupType,
      entryTime: new Date(position.entryTime).toISOString(),
      entryPrice: position.entryPrice,
      exitTime: new Date(trade.exitTime).toISOString(),
      exitPrice: trade.exitPrice,
      side: position.side,
      quantity: position.quantity,
      stopLoss: position.stopLoss,
      takeProfit: position.takeProfit,
      pnl: trade.pnl,
      pnlPercent: trade.pnlPercent,
      commission: trade.commission,
      netPnl: trade.netPnl,
      exitReason: trade.exitReason,
      status: 'CLOSED',
      marketType: this.config.marketType,
    }));
  }
}
