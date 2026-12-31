import type { Kline, TradingSetup } from '@marketmind/types';
import { getNextOpenTime, TRADING_DEFAULTS, type TimeInterval } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import {
  AUTO_TRADING_BATCH,
  AUTO_TRADING_TIMING,
  TIME_MS,
} from '../../../constants';
import { db } from '../../../db';
import {
  autoTradingConfig,
  tradingProfiles,
  wallets,
} from '../../../db/schema';
import type { CandleSeriesKey } from '../../klines/candle-series-key';
import { prefetchKlinesAsync } from '../../klines/kline-prefetch';
import { LIVE_STRATEGY, liveStrategyHub } from '../../live-strategy';
import type { PineStrategyLoader } from '../../pine/PineStrategyLoader';
import type { StrategyPlots } from '../../pine/strategy-plots';
import type { PineStrategy } from '../../pine/types';
import {
  createBatchResult,
  outputBatchResults,
  WatcherLogBuffer,
  type WatcherResult,
} from '../watcher-batch-logger';
import { serializeError } from '../../../utils/errors';
import type { AutoTradingConfig, SignalSuggestion } from '../../../db/schema';
import { applyProfileOverrides, enabledStrategyIdsOf } from '../profile-applicator';
import { binanceNow } from '../../binance/binance-time-sync';
import { newestClosedOpenTimeOf } from '../../klines/newest-closed-candle';
import { type ActiveWatcher, createWatcherId, type SignalProcessorDeps } from '../types';
import { log, yieldToEventLoop } from '../utils';
import { closeTradesTheirStrategyLeft } from './strategy-exits';
import { setupOfSuggestion } from './suggested-setup';
import {
  runSetupDetection,
  handleSemiAssistedSetups,
  emitLogsToWebSocket,
} from './signal-helpers';

const CANDLE_CLOSE_SAFETY_BUFFER_MS = AUTO_TRADING_TIMING.CANDLE_CLOSE_SAFETY_BUFFER_MS;
const BATCH_SIZE = parseInt(
  process.env['WATCHER_BATCH_SIZE'] ?? String(AUTO_TRADING_BATCH.WATCHER_BATCH_SIZE),
  10
);
const LONGEST_ROTATION_RECHECK_MS = 5_000;
const VERBOSE_BATCH_LOGS = process.env['VERBOSE_BATCH_LOGS'] === 'true';

const seriesOf = ({ symbol, interval, marketType }: ActiveWatcher): CandleSeriesKey => ({ symbol, interval, marketType });

const newestClosedOpenTime = (watcher: ActiveWatcher): number => {
  const byClock = newestClosedOpenTimeOf(watcher.interval as TimeInterval);
  return Math.max(byClock, liveStrategyHub.streamedOpenTime(seriesOf(watcher)) ?? byClock);
};

const isTooLateToEnter = ({ openTime }: Kline, interval: TimeInterval): boolean => {
  const closedAt = getNextOpenTime(openTime, interval);
  const { ENTRY_MAX_DELAY_MS, ENTRY_MAX_DELAY_OF_INTERVAL } = AUTO_TRADING_TIMING;
  return binanceNow() - closedAt > Math.min(ENTRY_MAX_DELAY_MS, (closedAt - openTime) * ENTRY_MAX_DELAY_OF_INTERVAL);
};

interface EntrySettings {
  walletBalance: number;
  effectiveConfig: AutoTradingConfig | null;
  enabledIds: string[];
}

const readEntrySettings = async ({ walletId, profileId, enabledStrategies }: ActiveWatcher): Promise<EntrySettings> => {
  const [[walletRow], [baseConfig]] = await Promise.all([
    db.select({ currentBalance: wallets.currentBalance })
      .from(wallets).where(eq(wallets.id, walletId)).limit(1),
    db.select().from(autoTradingConfig)
      .where(eq(autoTradingConfig.walletId, walletId)).limit(1),
  ]);
  const [profileRow] = baseConfig && profileId
    ? await db.select().from(tradingProfiles).where(eq(tradingProfiles.id, profileId)).limit(1)
    : [];

  return {
    walletBalance: parseFloat(walletRow?.currentBalance ?? '0'),
    effectiveConfig: baseConfig ? applyProfileOverrides(baseConfig, profileRow) : null,
    enabledIds: enabledStrategyIdsOf({ config: baseConfig, profile: profileRow }) ?? enabledStrategies,
  };
};

interface SetupsToExecute {
  detectedSetups: TradingSetup[];
  watcher: ActiveWatcher;
  enabledStrategies: PineStrategy[];
  closedKlines: Kline[];
  logBuffer: WatcherLogBuffer;
}

interface EntryScan {
  watcher: ActiveWatcher;
  lastCandle: Kline;
  strategies: PineStrategy[];
  enabledIds: string[];
  logBuffer: WatcherLogBuffer;
}

const strategiesThatMayEnter = ({ watcher, lastCandle, strategies, enabledIds, logBuffer }: EntryScan): PineStrategy[] => {
  const isLate = isTooLateToEnter(lastCandle, watcher.interval as TimeInterval);
  if (watcher.takesNoEntries) logBuffer.log('~', 'The coin left the ranking: only its open trade is followed');
  if (isLate) logBuffer.warn('!', 'The candle closed too long ago: no entry is taken from it', { closeTime: new Date(lastCandle.closeTime).toISOString() });
  return watcher.takesNoEntries || isLate ? [] : strategies.filter((s) => enabledIds.includes(s.metadata.id));
};

export interface SuggestedTradeRequest {
  suggestion: SignalSuggestion;
  positionSizePercent?: string;
}

export interface SuggestedTradeOutcome {
  executionId: string | null;
  refusal: string | null;
}

const WATCHER_STOPPED = 'The watcher of this suggestion is stopped. Start it to open the trade.';
const ENTRY_NOT_OPENED = 'The trade was not opened. See the auto-trading log.';

export interface SignalProcessorConfig {
  strategies: Pick<PineStrategyLoader, 'loadAllCached'>;
}

export class SignalProcessor {
  private processingQueue: string[] = [];
  private isProcessingQueue = false;
  private readonly inFlight = new Map<string, Promise<void>>();
  private batchCounter = 0;
  private cycleCounter = 0;
  private pendingResults: WatcherResult[] = [];
  private pendingCycleId: number | null = null;
  private pendingCycleStartTime: Date | null = null;
  private walletEconomyMode = new Map<string, boolean>();
  private readonly recheckCounts = new Map<string, number>();

  constructor(
    private deps: SignalProcessorDeps,
    private readonly config: SignalProcessorConfig
  ) {}

  queueWatcherProcessing(watcherId: string): void {
    this.addToProcessingQueue([watcherId]);
  }

  addToProcessingQueue(watcherIds: string[]): void {
    for (const watcherId of watcherIds) {
      if (!this.processingQueue.includes(watcherId)) this.processingQueue.push(watcherId);
    }
    if (this.isProcessingQueue) this.startQueuedWatchers();
    else void this.processWatcherQueue();
  }

  async openSuggestedTrade({ suggestion, positionSizePercent }: SuggestedTradeRequest): Promise<SuggestedTradeOutcome> {
    const activeWatchers = this.deps.getActiveWatchers();
    const watcher = activeWatchers.get(suggestion.watcherId ?? '');
    if (!watcher) return { executionId: null, refusal: WATCHER_STOPPED };

    const [strategies, closedKlines] = await Promise.all([
      this.config.strategies.loadAllCached(),
      liveStrategyHub.open(seriesOf(watcher), newestClosedOpenTime(watcher)),
    ]);
    const suggested = strategies.filter(({ metadata }) => metadata.id === suggestion.strategyId);
    const logBuffer = new WatcherLogBuffer(suggestion.watcherId ?? '', watcher.symbol, watcher.interval, watcher.marketType, watcher.profileName);
    const executionId = await this.deps.executeSetupSafe(
      watcher, setupOfSuggestion(suggestion), suggested, closedKlines, logBuffer, positionSizePercent ? { positionSizePercent } : {}
    );

    const result = logBuffer.toResult('success', undefined, closedKlines.length);
    emitLogsToWebSocket([result], activeWatchers);
    return { executionId, refusal: executionId ? null : result.rejections.at(-1)?.reason ?? ENTRY_NOT_OPENED };
  }

  private async processWatcherQueue(): Promise<void> {
    if (this.isProcessingQueue) return;
    this.isProcessingQueue = true;

    try {
      if (this.pendingCycleId === null) this.openCycle();
      this.batchCounter++;
      this.startQueuedWatchers();
      while (this.inFlight.size > 0) await Promise.race(this.inFlight.values());
      this.reportCycle();
    } catch (error) {
      log('✗ Could not report the watcher cycle', { error: serializeError(error) });
    } finally {
      this.isProcessingQueue = false;
    }
  }

  private openCycle(): void {
    this.cycleCounter++;
    this.pendingCycleId = this.cycleCounter;
    this.pendingCycleStartTime = new Date();
    this.pendingResults = [];
    void this.rotateInBackground();
  }

  private async rotateInBackground(): Promise<void> {
    try {
      const newWatcherIds = await this.deps.checkAllRotationsOnce();
      if (newWatcherIds.length > 0) this.addToProcessingQueue(newWatcherIds);
    } catch (error) {
      log('✗ Could not check the symbol rotation', { error: serializeError(error) });
    }
  }

  private startQueuedWatchers(): void {
    while (this.inFlight.size < BATCH_SIZE) {
      const next = this.processingQueue.findIndex((watcherId) => !this.inFlight.has(watcherId));
      if (next < 0) return;
      const [watcherId] = this.processingQueue.splice(next, 1);
      if (watcherId) this.inFlight.set(watcherId, this.processAndRecord(watcherId));
    }
  }

  private async processAndRecord(watcherId: string): Promise<void> {
    await yieldToEventLoop();
    this.recordResult(await this.processWatcherWithBuffer(watcherId));
    this.inFlight.delete(watcherId);
    this.startQueuedWatchers();
  }

  private recordResult(result: WatcherResult): void {
    const existingIndex = this.pendingResults.findIndex(({ watcherId }) => watcherId === result.watcherId);
    if (existingIndex >= 0) this.pendingResults[existingIndex] = result;
    else this.pendingResults.push(result);
  }

  private reportCycle(): void {
    if (this.pendingResults.length === 0 || this.pendingCycleId === null || !this.pendingCycleStartTime) return;

    const isWaitingForWatchers = this.pendingResults.some(({ status }) => status === 'pending');
    const unifiedResult = createBatchResult(this.pendingCycleId, this.pendingCycleStartTime, this.pendingResults);

    if (!isWaitingForWatchers) {
      this.pendingCycleId = null;
      this.pendingCycleStartTime = null;
      this.pendingResults = [];
    }

    outputBatchResults(unifiedResult, VERBOSE_BATCH_LOGS, this.deps.getConfigCacheStats());
    emitLogsToWebSocket(unifiedResult.watcherResults, this.deps.getActiveWatchers());
  }

  private async processWatcherWithBuffer(watcherId: string): Promise<WatcherResult> {
    const activeWatchers = this.deps.getActiveWatchers();
    const watcher = activeWatchers.get(watcherId);
    if (!watcher) {
      return {
        watcherId,
        symbol: 'unknown',
        interval: 'unknown',
        marketType: 'unknown',
        status: 'error',
        reason: 'Watcher not found',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      };
    }

    const logBuffer = new WatcherLogBuffer(
      watcherId,
      watcher.symbol,
      watcher.interval,
      watcher.marketType,
      watcher.profileName
    );

    const isRecentlyRotated = this.deps.isWatcherRecentlyRotated(watcherId);

    try {
      const result = await this.processWatcherCore(watcher, logBuffer);
      result.isRecentlyRotated = isRecentlyRotated;
      return result;
    } catch (error) {
      logBuffer.error('✗', 'Error processing watcher', {
        error: serializeError(error),
      });
      const result = logBuffer.toResult('error', serializeError(error));
      result.isRecentlyRotated = isRecentlyRotated;
      return result;
    }
  }

  private async processWatcherCore(
    watcher: ActiveWatcher,
    logBuffer: WatcherLogBuffer
  ): Promise<WatcherResult> {
    const watcherId = createWatcherId(watcher);

    logBuffer.log('>', 'Processing watcher');

    const klinesAndCandle = await this.loadKlinesData(watcher, watcherId, logBuffer);
    if (!klinesAndCandle) return logBuffer.toResult('pending', 'Kline backfill in progress');
    if (klinesAndCandle === 'no-candles') {
      logBuffer.warn('!', 'No closed candles available');
      return logBuffer.toResult('skipped', 'No closed candles');
    }

    const { closedKlines, lastCandle } = klinesAndCandle;

    const timingResult = this.handleCandleTiming(watcher, watcherId, lastCandle, logBuffer);
    if (timingResult) return timingResult;

    const areEntriesDecided = watcher.lastProcessedCandleOpenTime === lastCandle.openTime;
    const areExitsChecked = watcher.exitsCheckedOpenTime === lastCandle.openTime;
    if (areEntriesDecided && areExitsChecked) {
      logBuffer.log('~', 'Candle already processed');
      return logBuffer.toResult('skipped', 'Already processed');
    }

    const strategies = await this.config.strategies.loadAllCached();
    const evaluateLastCandle = (strategy: PineStrategy): Promise<StrategyPlots> =>
      liveStrategyHub.evaluateCandle(seriesOf(watcher), strategy, lastCandle.openTime);

    if (!areExitsChecked) {
      const { failed } = await closeTradesTheirStrategyLeft({ watcher, lastCandle, strategies, evaluateLastCandle, logBuffer });
      const willCloseAgainShortly = this.settleExitCheck(watcher, lastCandle, failed);
      if (willCloseAgainShortly) return logBuffer.toResult('pending', 'Closing a trade again shortly');
    }
    if (areEntriesDecided) {
      this.recheckCounts.delete(watcherId);
      return logBuffer.toResult('skipped', 'Already processed');
    }

    const { walletBalance, effectiveConfig, enabledIds } = await readEntrySettings(watcher);
    if (this.isWaitingForCapital(watcher.walletId, walletBalance, logBuffer)) {
      return logBuffer.toResult('skipped', 'Economy mode - waiting for capital');
    }

    const enabledStrategies = strategiesThatMayEnter({ watcher, lastCandle, strategies, enabledIds, logBuffer });
    const directionMode = effectiveConfig?.directionMode ?? 'auto';

    logBuffer.log('>', 'Scanning for setups', {
      strategies: enabledStrategies.length,
      directionMode,
      klines: closedKlines.length,
    });

    const detectedSetups = await runSetupDetection(
      closedKlines, enabledStrategies, effectiveConfig, directionMode, watcher, logBuffer,
      evaluateLastCandle
    );

    watcher.lastProcessedCandleOpenTime = lastCandle.openTime;
    this.recheckCounts.delete(watcherId);

    this.deps.incrementBarsForOpenTrades(watcher.symbol, watcher.interval, parseFloat(lastCandle.close)).catch((error: unknown) => {
      logBuffer.warn('!', 'Failed to increment bars for open trades', {
        error: serializeError(error),
      });
    });

    if (detectedSetups.length === 0) {
      logBuffer.log('·', 'No setups found');
    } else if (effectiveConfig?.tradingMode === 'semi_assisted') {
      await handleSemiAssistedSetups(
        detectedSetups, watcher, watcherId, effectiveConfig,
        enabledStrategies, closedKlines, lastCandle, this.deps, logBuffer
      );
    } else {
      await this.executeSetups({ detectedSetups, watcher, enabledStrategies, closedKlines, logBuffer });
    }

    watcher.lastProcessedTime = Date.now();
    return logBuffer.toResult('success', undefined, closedKlines.length);
  }

  private async executeSetups({ detectedSetups, watcher, enabledStrategies, closedKlines, logBuffer }: SetupsToExecute): Promise<void> {
    for (const setup of detectedSetups) {
      const executed = await this.deps.executeSetupSafe(watcher, setup, enabledStrategies, closedKlines, logBuffer);
      if (executed) logBuffer.incrementTrades();
    }
  }

  private settleExitCheck(watcher: ActiveWatcher, { openTime }: Kline, failed: number): boolean {
    const watcherId = createWatcherId(watcher);
    if (failed === 0) {
      watcher.exitsCheckedOpenTime = openTime;
      return false;
    }
    if (this.checkAgainShortly(watcherId)) return true;
    setTimeout(() => this.queueWatcherProcessing(watcherId), AUTO_TRADING_TIMING.EXIT_RECHECK_MS);
    return false;
  }

  private isWaitingForCapital(walletId: string, walletBalance: number, logBuffer: WatcherLogBuffer): boolean {
    const wasInEconomyMode = this.walletEconomyMode.get(walletId) ?? false;
    const balance = walletBalance.toFixed(2);

    if (walletBalance <= TRADING_DEFAULTS.MIN_TRADE_VALUE_USD) {
      this.walletEconomyMode.set(walletId, true);
      logBuffer.log('~', 'Economy mode - no available capital', { balance });
      return true;
    }

    if (wasInEconomyMode) {
      this.walletEconomyMode.set(walletId, false);
      logBuffer.log('>', 'Waking up from economy mode', { balance });
      void this.rotateInBackground();
    }
    return false;
  }

  private async loadKlinesData(
    watcher: ActiveWatcher,
    watcherId: string,
    logBuffer: WatcherLogBuffer
  ): Promise<{ closedKlines: Kline[]; lastCandle: Kline } | null | 'no-candles'> {
    const series = seriesOf(watcher);
    const closedKlines = await liveStrategyHub.open(series, newestClosedOpenTime(watcher));

    if (closedKlines.length < LIVE_STRATEGY.MIN_CANDLES) {
      logBuffer.log('>', 'Kline backfill in progress', { count: closedKlines.length, required: LIVE_STRATEGY.MIN_CANDLES });
      liveStrategyHub.release(series);
      prefetchKlinesAsync({ ...series, targetCount: LIVE_STRATEGY.SERIES_CANDLES, silent: true });
      setTimeout(() => {
        this.queueWatcherProcessing(watcherId);
      }, AUTO_TRADING_TIMING.BACKFILL_RECHECK_MS);
      return null;
    }

    const lastCandle = closedKlines.at(-1);
    return lastCandle ? { closedKlines, lastCandle } : 'no-candles';
  }

  private checkAgainShortly(watcherId: string): boolean {
    const checks = this.recheckCounts.get(watcherId) ?? 0;
    if (checks >= AUTO_TRADING_TIMING.MAX_RECHECKS) {
      this.recheckCounts.delete(watcherId);
      return false;
    }
    this.recheckCounts.set(watcherId, checks + 1);
    setTimeout(() => {
      this.queueWatcherProcessing(watcherId);
    }, AUTO_TRADING_TIMING.FIRST_RECHECK_MS * 2 ** checks);
    return true;
  }

  private handleCandleTiming(
    watcher: ActiveWatcher,
    watcherId: string,
    lastCandle: Kline,
    logBuffer: WatcherLogBuffer
  ): WatcherResult | null {
    const now = Date.now();
    const pendingRotation = this.deps.getRotationPendingWatcher(watcherId);
    if (pendingRotation) {
      const targetSafeTime = pendingRotation.targetCandleClose + CANDLE_CLOSE_SAFETY_BUFFER_MS;
      if (now < targetSafeTime) {
        const remainingMs = targetSafeTime - now;
        logBuffer.log('>', 'Rotation sync pending', {
          targetCandleClose: new Date(pendingRotation.targetCandleClose).toISOString(),
          remainingMs,
        });

        if (remainingMs > 0 && remainingMs < 10 * TIME_MS.MINUTE) {
          setTimeout(() => {
            this.queueWatcherProcessing(watcherId);
          }, Math.min(remainingMs + 100, LONGEST_ROTATION_RECHECK_MS));
        }

        return logBuffer.toResult('pending', `Rotation sync: ${Math.ceil(remainingMs / 1000)}s`);
      }

      this.deps.deleteRotationPendingWatcher(watcherId);
      logBuffer.log('✓', 'Rotation sync complete, processing normally');
    }

    if (lastCandle.openTime < newestClosedOpenTime(watcher)) {
      const missingFrom = getNextOpenTime(lastCandle.openTime, watcher.interval as TimeInterval);
      logBuffer.log('~', 'Waiting for latest candle', {
        expected: new Date(missingFrom).toISOString(),
        actual: new Date(lastCandle.openTime).toISOString(),
      });
      return this.checkAgainShortly(watcherId)
        ? logBuffer.toResult('pending', 'Waiting for latest candle')
        : logBuffer.toResult('skipped', 'Latest candle not available');
    }

    return null;
  }
}
