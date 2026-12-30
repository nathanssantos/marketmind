import { getPreviousOpenTime, INTERVAL_MS, type ExchangeId, type MarketType, type TimeInterval } from '@marketmind/types';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../../../db';
import {
  activeWatchers as activeWatchersTable,
  autoTradingConfig,
  tradingProfiles,
} from '../../../db/schema';
import { isLiveWalletId, isWalletActive } from '../../database/walletQueries';
import { serializeError } from '../../../utils/errors';
import { candleSeriesId, type CandleSeriesKey } from '../../candle-series-key';
import { newestClosedOpenTimeOf } from '../../newest-closed-candle';
import type { KlineCloseHandler } from '../../binance-kline-stream-base';
import type { KlineStreamSubscriber } from '../../exchange-stream-factory';
import { prefetchKlines } from '../../kline-prefetch';
import { LIVE_STRATEGY, liveStrategyHub } from '../../live-strategy';
import { enabledStrategyIdsOf } from '../../profile-applicator';
import {
  outputStartupResults,
  StartupLogBuffer,
} from '../../watcher-batch-logger';
import { type ActiveWatcher, createWatcherId, type WatcherManagerDeps } from '../types';
import { log } from '../utils';
import { msUntilCheckAfterClose, runAfterEachClose } from './candle-close-timer';

const isInterval = (interval: string): interval is TimeInterval => interval in INTERVAL_MS;

export interface WalletPauseInfo {
  pausedAt: Date;
  reason: string;
}

export class WatcherManager {
  private activeWatchers: Map<string, ActiveWatcher> = new Map();
  private configCache: Map<string, { data: typeof autoTradingConfig.$inferSelect; timestamp: number }> = new Map();
  private configCacheMetrics = { hits: 0, misses: 0, preloads: 0 };
  private pausedWallets: Map<string, WalletPauseInfo> = new Map();
  private warmUps: Promise<void> = Promise.resolve();
  private readonly wokenByStream = new WeakSet<KlineStreamSubscriber>();

  constructor(private deps: WatcherManagerDeps) {}

  pauseWatchersForWallet(walletId: string, reason: string): void {
    if (this.pausedWallets.has(walletId)) {
      log('~ Wallet already paused', { walletId });
      return;
    }
    this.pausedWallets.set(walletId, { pausedAt: new Date(), reason });
    log('~ Watchers paused for wallet', { walletId, reason });
  }

  resumeWatchersForWallet(walletId: string): void {
    const pauseInfo = this.pausedWallets.get(walletId);
    if (!pauseInfo) return;

    this.pausedWallets.delete(walletId);
    const pausedDuration = Date.now() - pauseInfo.pausedAt.getTime();
    log('✓ Watchers resumed for wallet', { walletId, wasReason: pauseInfo.reason, pausedDurationMs: pausedDuration });
  }

  isWalletPaused(walletId: string): boolean {
    return this.pausedWallets.has(walletId);
  }

  getPausedWalletInfo(walletId: string): WalletPauseInfo | undefined {
    return this.pausedWallets.get(walletId);
  }

  getPausedWallets(): Map<string, WalletPauseInfo> {
    return new Map(this.pausedWallets);
  }

  getActiveWatchersMap(): Map<string, ActiveWatcher> {
    return this.activeWatchers;
  }

  async startWatcher(
    walletId: string,
    userId: string,
    symbol: string,
    interval: string,
    profileId?: string,
    skipDbPersist: boolean = false,
    marketType: MarketType = 'FUTURES',
    isManual: boolean = true,
    _runImmediateCheck: boolean = false,
    silent: boolean = false,
    targetCandleClose?: number,
    exchange: ExchangeId = 'BINANCE'
  ): Promise<void> {
    const watcherId = createWatcherId({ walletId, symbol, interval, marketType });

    if (this.activeWatchers.has(watcherId)) {
      if (!silent) log('! Watcher already exists', { watcherId });
      return;
    }

    if (!isInterval(interval)) {
      log('! Unknown interval, watcher not started', { watcherId, interval });
      return;
    }

    if (!(await isWalletActive(walletId))) {
      if (!silent) log('! Wallet is inactive, watcher not started', { walletId });
      await db.delete(activeWatchersTable).where(eq(activeWatchersTable.walletId, walletId));
      return;
    }

    if (marketType === 'SPOT' && (await isLiveWalletId(walletId))) {
      if (!silent) log('! Orders on live spot wallets are turned off, watcher not started', { watcherId });
      return;
    }

    const config = await this.deps.getCachedConfig(walletId, userId);

    if (!config || !(config as { isEnabled?: boolean }).isEnabled) {
      if (!silent) log('! Auto-trading not enabled for wallet', { walletId });
      await db
        .delete(activeWatchersTable)
        .where(eq(activeWatchersTable.walletId, walletId));
      if (!silent) log('✗ Removed stale watcher from database', { walletId });
      return;
    }

    const [profile] = profileId
      ? await db.select().from(tradingProfiles).where(eq(tradingProfiles.id, profileId)).limit(1)
      : [];
    if (profileId && !profile && !silent) log('! Profile not found, falling back to global config', { profileId });

    const profileName = profile?.name;
    const enabledStrategies = enabledStrategyIdsOf({ config: config as { enabledSetupTypes: string }, profile }) ?? [];

    if (enabledStrategies.length === 0) {
      if (!silent) log('! No strategies enabled', { walletId, enabledStrategies, profileId });
      await db
        .delete(activeWatchersTable)
        .where(
          and(
            eq(activeWatchersTable.walletId, walletId),
            eq(activeWatchersTable.symbol, symbol),
            eq(activeWatchersTable.interval, interval),
            eq(activeWatchersTable.marketType, marketType)
          )
        );
      return;
    }

    if (!skipDbPersist) {
      const existingWatcher = await db
        .select()
        .from(activeWatchersTable)
        .where(
          and(
            eq(activeWatchersTable.walletId, walletId),
            eq(activeWatchersTable.symbol, symbol),
            eq(activeWatchersTable.interval, interval),
            eq(activeWatchersTable.marketType, marketType)
          )
        )
        .limit(1);

      if (existingWatcher.length === 0) {
        await db.insert(activeWatchersTable).values({
          id: watcherId,
          userId,
          walletId,
          symbol,
          interval,
          marketType,
          exchange,
          profileId: profileId ?? null,
          startedAt: new Date(),
          isManual,
        });
      } else if (existingWatcher[0] && existingWatcher[0].profileId !== profileId) {
        await db
          .update(activeWatchersTable)
          .set({ profileId: profileId ?? null })
          .where(eq(activeWatchersTable.id, watcherId));
      }
    }

    const isFromRotation = targetCandleClose !== undefined;
    const newestClosed = newestClosedOpenTimeOf(interval);
    const lastProcessedCandleOpenTime = isFromRotation ? getPreviousOpenTime(newestClosed, interval) : newestClosed;

    if (isFromRotation && !silent) {
      log('> [Rotation] Watcher initialized for rotation', {
        watcherId,
        targetCandleClose: new Date(targetCandleClose).toISOString(),
        lastProcessedCandleOpenTime: new Date(lastProcessedCandleOpenTime).toISOString(),
      });
    }

    if (this.activeWatchers.has(watcherId)) return;
    const watcher: ActiveWatcher = {
      walletId,
      userId,
      symbol,
      interval,
      marketType,
      exchange,
      enabledStrategies,
      profileId,
      profileName,
      stopTimer: runAfterEachClose(interval, () => this.deps.queueWatcherProcessing(watcherId)),
      lastProcessedTime: Date.now(),
      lastProcessedCandleOpenTime,
      isManual,
    };

    this.activeWatchers.set(watcherId, watcher);

    const { getKlineStreamService } = await import('../../exchange-stream-factory');
    const streamService = await getKlineStreamService(exchange, marketType);
    await streamService.subscribe(symbol, interval);
    this.wakeOnCandleClose(streamService);

    await this.deps.ensureBtcKlineStream(walletId, userId, interval, marketType);
    this.warmUpInTurn(watcherId, { symbol, interval, marketType });
  }

  private warmUpInTurn(watcherId: string, series: CandleSeriesKey): void {
    this.warmUps = this.warmUps
      .then(async () => {
        if (!this.activeWatchers.has(watcherId)) return;
        await prefetchKlines({ ...series, targetCount: LIVE_STRATEGY.SERIES_CANDLES, silent: true });
        if (!this.activeWatchers.has(watcherId)) return;
        await liveStrategyHub.open(series, newestClosedOpenTimeOf(series.interval as TimeInterval));
        if (this.activeWatchers.has(watcherId)) this.deps.queueWatcherProcessing(watcherId);
        else if (![...this.activeWatchers.values()].some((watcher) => candleSeriesId(watcher) === candleSeriesId(series))) liveStrategyHub.release(series);
      })
      .catch((error: unknown) => log('! Could not load the candles ahead of the first close', { ...series, error: serializeError(error) }));
  }

  async stopWatcher(walletId: string, symbol: string, interval: string, marketType: MarketType = 'FUTURES'): Promise<void> {
    const watcherId = createWatcherId({ walletId, symbol, interval, marketType });
    const watcher = this.activeWatchers.get(watcherId);

    if (!watcher) {
      log('! Watcher not found', { watcherId });
      return;
    }

    await this.release(watcherId, watcher);

    await db
      .delete(activeWatchersTable)
      .where(
        and(
          eq(activeWatchersTable.walletId, walletId),
          eq(activeWatchersTable.symbol, symbol),
          eq(activeWatchersTable.interval, interval),
          eq(activeWatchersTable.marketType, marketType)
        )
      );

    log('✗ Watcher stopped', { watcherId, marketType });
  }

  private async release(watcherId: string, watcher: ActiveWatcher): Promise<void> {
    watcher.stopTimer();
    this.activeWatchers.delete(watcherId);
    await this.leaveStream(watcher);
  }

  private async leaveStream({ symbol, interval, marketType, exchange }: ActiveWatcher): Promise<void> {
    const { getKlineStreamService } = await import('../../exchange-stream-factory');
    const streamService = await getKlineStreamService(exchange, marketType);
    streamService.unsubscribe(symbol, interval);

    const isStillWatched = [...this.activeWatchers.values()].some(
      (other) => other.symbol === symbol && other.interval === interval && other.marketType === marketType
    );
    if (!isStillWatched) liveStrategyHub.release({ symbol, interval, marketType });

    await this.deps.cleanupBtcKlineStreamIfNeeded(interval, marketType);
  }

  private wakeOnCandleClose(streamService: KlineStreamSubscriber): void {
    if (!streamService.onKlineClose || this.wokenByStream.has(streamService)) return;
    this.wokenByStream.add(streamService);

    const onClose: KlineCloseHandler = (candle) => {
      const { symbol, interval, marketType } = candle;
      liveStrategyHub.candleClosed({ symbol, interval, marketType }, candle);
      for (const [watcherId, watcher] of this.activeWatchers) {
        if (watcher.symbol === symbol && watcher.interval === interval && watcher.marketType === marketType)
          {this.deps.queueWatcherProcessing(watcherId);}
      }
    };
    streamService.onKlineClose(onClose);
  }

  setWatcherProfile({ watcherId, profile }: { watcherId: string; profile: { id: string; name: string } | null }): void {
    const watcher = this.activeWatchers.get(watcherId);
    if (!watcher) return;
    watcher.profileId = profile?.id;
    watcher.profileName = profile?.name;
  }

  forgetProfile(profileId: string): void {
    for (const [watcherId, watcher] of this.activeWatchers) if (watcher.profileId === profileId) this.setWatcherProfile({ watcherId, profile: null });
  }

  async stopAllWatchersForWallet(walletId: string): Promise<void> {
    const watchersToStop = [...this.activeWatchers].filter(([, watcher]) => watcher.walletId === walletId);
    for (const [watcherId, watcher] of watchersToStop) {
      watcher.stopTimer();
      this.activeWatchers.delete(watcherId);
    }

    await db
      .delete(activeWatchersTable)
      .where(eq(activeWatchersTable.walletId, walletId));
    for (const [, watcher] of watchersToStop) await this.leaveStream(watcher);

    log('✗ All watchers stopped for wallet', { walletId, count: watchersToStop.length });

    if (this.activeWatchers.size === 0) {
      this.deps.clearCaches();
      log('>Caches cleared - no active watchers');
    }
  }

  getActiveWatchers(): { watcherId: string; symbol: string; interval: string; marketType: MarketType; profileId?: string; profileName?: string; isManual: boolean }[] {
    return Array.from(this.activeWatchers.entries()).map(([watcherId, watcher]) => ({
      watcherId,
      symbol: watcher.symbol,
      interval: watcher.interval,
      marketType: watcher.marketType,
      profileId: watcher.profileId,
      profileName: watcher.profileName,
      isManual: watcher.isManual,
    }));
  }

  getWatcherStatus(walletId: string): { active: boolean; watchers: number } {
    let count = 0;
    for (const watcher of this.activeWatchers.values()) {
      if (watcher.walletId === walletId) {
        count++;
      }
    }
    return { active: count > 0, watchers: count };
  }

  async getWatcherStatusFromDb(walletId: string): Promise<{ active: boolean; watchers: number; watcherDetails: { symbol: string; interval: string; marketType: MarketType; profileId?: string; profileName?: string; isManual: boolean }[] }> {
    const persistedWatchers = await db
      .select()
      .from(activeWatchersTable)
      .where(eq(activeWatchersTable.walletId, walletId));

    const watcherDetails: { symbol: string; interval: string; marketType: MarketType; profileId?: string; profileName?: string; isManual: boolean }[] = [];

    for (const w of persistedWatchers) {
      let profileName: string | undefined;
      if (w.profileId) {
        const [profile] = await db
          .select({ name: tradingProfiles.name })
          .from(tradingProfiles)
          .where(eq(tradingProfiles.id, w.profileId))
          .limit(1);
        profileName = profile?.name;
      }
      watcherDetails.push({
        symbol: w.symbol,
        interval: w.interval,
        marketType: (w.marketType) ?? 'FUTURES',
        profileId: w.profileId ?? undefined,
        profileName,
        isManual: w.isManual,
      });
    }

    return {
      active: persistedWatchers.length > 0,
      watchers: persistedWatchers.length,
      watcherDetails,
    };
  }

  async restoreWatchersFromDb(): Promise<void> {
    const startupBuffer = new StartupLogBuffer();

    const persistedWatchers = await db
      .select()
      .from(activeWatchersTable);

    if (persistedWatchers.length === 0) {
      return;
    }

    startupBuffer.setPersistedCount(persistedWatchers.length);

    const walletIds = [...new Set(persistedWatchers.map(w => w.walletId))];
    if (walletIds.length > 0) {
      const configs = await db
        .select()
        .from(autoTradingConfig)
        .where(inArray(autoTradingConfig.walletId, walletIds));

      for (const config of configs) {
        this.configCache.set(config.walletId, { data: config, timestamp: Date.now() });
        this.configCacheMetrics.preloads++;
      }
      startupBuffer.setPreloadedConfigs(configs.length, walletIds.length);
    }

    for (const pw of persistedWatchers) {
      const marketType = (pw.marketType) ?? 'FUTURES';
      const exchange = (pw.exchange as ExchangeId) ?? 'BINANCE';

      try {
        await this.startWatcher(
          pw.walletId,
          pw.userId,
          pw.symbol,
          pw.interval,
          pw.profileId ?? undefined,
          true,
          marketType,
          pw.isManual,
          false,
          true,
          undefined,
          exchange
        );

        startupBuffer.addRestoredWatcher({
          symbol: pw.symbol,
          interval: pw.interval,
          marketType,
          profileId: pw.profileId ?? undefined,
          isManual: pw.isManual,
          status: 'success',
          nextCandleClose: new Date(Date.now() + msUntilCheckAfterClose(pw.interval as TimeInterval, Date.now())),
        });
      } catch (error) {
        startupBuffer.addRestoredWatcher({
          symbol: pw.symbol,
          interval: pw.interval,
          marketType,
          profileId: pw.profileId ?? undefined,
          isManual: pw.isManual,
          status: 'failed',
          error: serializeError(error),
        });
      }
    }

    const results = startupBuffer.getResults();
    outputStartupResults(results.watchers, results.persistedCount, results.durationMs, results.preloadedConfigs, results.walletCount);
  }

  getDynamicWatcherCount(walletId: string): number {
    let count = 0;
    for (const watcher of this.activeWatchers.values()) {
      if (watcher.walletId === walletId && !watcher.isManual) {
        count++;
      }
    }
    return count;
  }

  getManualWatcherCount(walletId: string): number {
    let count = 0;
    for (const watcher of this.activeWatchers.values()) {
      if (watcher.walletId === walletId && watcher.isManual) {
        count++;
      }
    }
    return count;
  }

  getConfigCacheStats(): { size: number; hits: number; misses: number; preloads: number; hitRate: number } {
    const total = this.configCacheMetrics.hits + this.configCacheMetrics.misses;
    return {
      size: this.configCache.size,
      hits: this.configCacheMetrics.hits,
      misses: this.configCacheMetrics.misses,
      preloads: this.configCacheMetrics.preloads,
      hitRate: total > 0 ? this.configCacheMetrics.hits / total : 0,
    };
  }

  resetCacheMetrics(): void {
    this.configCacheMetrics = { hits: 0, misses: 0, preloads: 0 };
  }
}
