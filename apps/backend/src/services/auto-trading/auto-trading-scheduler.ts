import type { MarketType } from '@marketmind/types';
import type { WatcherStart } from './types';
import { db } from '../../db';
import type { SuggestedTradeOutcome, SuggestedTradeRequest } from './processing/signal-processor';
import type { RotationSettings, SymbolSelectionSettings } from './rotation/rotation-settings';
import type { RotationConfig, RotationResult } from './dynamic-symbol-rotation';
import { opportunityCostManagerService } from './opportunity-cost-manager';
import {
  SignalProcessor,
  OrderExecutor,
  CacheManager,
  BtcStreamManager,
  WatcherManager,
  RotationManager,
} from './index';
import { createStrategyLibrary } from '../pine/strategy-library';

export class AutoTradingScheduler {
  private cacheManager: CacheManager;
  private btcStreamManager: BtcStreamManager;
  private watcherManager: WatcherManager;
  private rotationManager: RotationManager;
  private signalProcessor: SignalProcessor;
  private orderExecutor: OrderExecutor;

  constructor() {
    this.cacheManager = new CacheManager();

    this.btcStreamManager = new BtcStreamManager({
      getCachedConfig: (walletId, userId) => this.cacheManager.getCachedConfig(walletId, userId),
      getActiveWatchers: () => this.watcherManager.getActiveWatchersMap(),
    });

    this.watcherManager = new WatcherManager({
      getCachedConfig: (walletId, userId) => this.cacheManager.getCachedConfig(walletId, userId),
      queueWatcherProcessing: (watcherId) => this.signalProcessor.queueWatcherProcessing(watcherId),
      ensureBtcKlineStream: (walletId, userId, interval, marketType) =>
        this.btcStreamManager.ensureBtcKlineStream(walletId, userId, interval, marketType),
      cleanupBtcKlineStreamIfNeeded: (interval, marketType) =>
        this.btcStreamManager.cleanupBtcKlineStreamIfNeeded(interval, marketType),
      preloadConfigs: (configs) => this.cacheManager.preloadConfigs(configs),
      clearCaches: () => this.cacheManager.clearAll(),
    });

    this.rotationManager = new RotationManager({
      startWatcher: (start) => this.watcherManager.startWatcher(start),
      stopWatcher: (...args) => this.watcherManager.stopWatcher(...args),
      addToProcessingQueue: (ids) => this.signalProcessor.addToProcessingQueue(ids),
      getActiveWatchers: () => this.watcherManager.getActiveWatchersMap(),
    });

    this.orderExecutor = new OrderExecutor({
      getBtcKlines: (interval, marketType) => this.cacheManager.getBtcKlines(interval, marketType),
      getHtfKlines: (request) => this.cacheManager.getHtfKlines(request),
      getCachedFundingRate: (symbol) => this.getCachedFundingRate(symbol),
      getCachedConfig: (walletId, userId) => this.cacheManager.getCachedConfig(walletId, userId),
      getWatcherStatus: (walletId) => this.watcherManager.getWatcherStatus(walletId),
    });

    this.signalProcessor = new SignalProcessor(
      {
        getActiveWatchers: () => this.watcherManager.getActiveWatchersMap(),
        executeSetupSafe: (entry) => this.orderExecutor.executeSetupSafe(entry),
        validateSetupFilters: (entry) => this.orderExecutor.validateSetupFilters(entry),
        isWatcherRecentlyRotated: (watcherId) => this.rotationManager.isWatcherRecentlyRotated(watcherId),
        getRotationPendingWatcher: (watcherId) => this.rotationManager.getRotationPendingWatcher(watcherId),
        deleteRotationPendingWatcher: (watcherId) => this.rotationManager.deleteRotationPendingWatcher(watcherId),
        incrementBarsForOpenTrades: (symbol, interval, currentPrice) =>
          this.incrementBarsForOpenTrades(symbol, interval, currentPrice),
        checkAllRotationsOnce: () => this.rotationManager.checkAllRotationsOnce(),
        getConfigCacheStats: () => this.cacheManager.getConfigCacheStats(),
      },
      { strategies: createStrategyLibrary() }
    );
  }

  openSuggestedTrade(request: SuggestedTradeRequest): Promise<SuggestedTradeOutcome> {
    return this.signalProcessor.openSuggestedTrade(request);
  }

  invalidateConfigCache(walletId: string): void {
    this.cacheManager.invalidateConfig(walletId);
  }

  private getCachedFundingRate(symbol: string): Promise<number | null> {
    return this.cacheManager.getFundingRate(symbol, async () => {
      const { getBinanceFuturesDataService } = await import('../binance/binance-futures-data');
      const markPrice = await getBinanceFuturesDataService().getMarkPrice(symbol);
      return markPrice?.lastFundingRate ?? null;
    });
  }

  private async incrementBarsForOpenTrades(symbol: string, interval: string, currentPrice: number): Promise<void> {
    await opportunityCostManagerService.countClosedCandle({ symbol, interval, currentPrice });
  }

  async startWatcher(start: WatcherStart): Promise<void> {
    await this.watcherManager.startWatcher(start);
  }

  forgetProfile(profileId: string): void {
    this.watcherManager.forgetProfile(profileId);
  }

  setWatcherProfile(assignment: { watcherId: string; profile: { id: string; name: string } | null }): void {
    this.watcherManager.setWatcherProfile(assignment);
  }

  async stopWatcher(walletId: string, symbol: string, interval: string, marketType: MarketType = 'FUTURES'): Promise<void> {
    await this.watcherManager.stopWatcher(walletId, symbol, interval, marketType);
  }

  async stopAllWatchersForWallet(walletId: string): Promise<void> {
    const watchersForgotten = this.watcherManager.stopAllWatchersForWallet(walletId);
    await this.rotationManager.stopDynamicRotation(walletId, false);
    this.rotationManager.cleanupWalletMaps(walletId);
    this.cacheManager.invalidateConfig(walletId);
    await watchersForgotten;
  }

  getWatcherStatus(walletId: string): ReturnType<WatcherManager['getWatcherStatus']> {
    return this.watcherManager.getWatcherStatus(walletId);
  }

  getActiveWatchers(): ReturnType<WatcherManager['getActiveWatchers']> {
    return this.watcherManager.getActiveWatchers();
  }

  getWatcherStatusFromDb(walletId: string): ReturnType<WatcherManager['getWatcherStatusFromDb']> {
    return this.watcherManager.getWatcherStatusFromDb(walletId);
  }

  async restoreWatchersFromDb(): Promise<void> {
    await this.watcherManager.restoreWatchersFromDb();
    await this.rotationManager.restoreRotationStates(
      await this.getPersistedWatchersForRotation(),
      (walletId) => this.watcherManager.getDynamicWatcherCount(walletId)
    );
  }

  private async getPersistedWatchersForRotation() {
    const { activeWatchers: activeWatchersTable } = await import('../../db/schema');
    const persistedWatchers = await db.select().from(activeWatchersTable);
    return persistedWatchers;
  }

  async startDynamicRotation(walletId: string, userId: string, settings: RotationSettings): Promise<void> {
    await this.rotationManager.startDynamicRotation(walletId, userId, settings);
  }

  async triggerManualRotation(walletId: string, userId: string, settings: SymbolSelectionSettings): Promise<RotationResult> {
    return this.rotationManager.triggerManualRotation(walletId, userId, settings);
  }

  getDynamicWatcherCount(walletId: string): number {
    return this.watcherManager.getDynamicWatcherCount(walletId);
  }

  isRotationActive(walletId: string): boolean {
    return this.rotationManager.isRotationActive(walletId);
  }

  getNextRotationTime(walletId: string): Date | null {
    return this.rotationManager.getNextRotationTime(walletId);
  }

  getRotationConfig(walletId: string): RotationConfig | null {
    return this.rotationManager.getRotationConfig(walletId);
  }

  getRotationProfileId(walletId: string): string | undefined {
    return this.rotationManager.getRotationProfileId(walletId);
  }
}

export const autoTradingScheduler = new AutoTradingScheduler();
