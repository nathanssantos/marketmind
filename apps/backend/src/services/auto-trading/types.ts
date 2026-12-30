import type { EntryChoices } from './execution/order-executor';
import type { ExchangeId, Kline, MarketType, VolumeFilterConfig } from '@marketmind/types';
import type { RotationConfig } from '../dynamic-symbol-rotation';
import type { FilterResults } from '../../utils/confluence-scoring';

export interface ActiveWatcher {
  walletId: string;
  userId: string;
  symbol: string;
  interval: string;
  marketType: MarketType;
  exchange: ExchangeId;
  enabledStrategies: string[];
  profileId?: string;
  profileName?: string;
  stopTimer: () => void;
  lastProcessedTime: number;
  lastProcessedCandleOpenTime?: number;
  exitsCheckedOpenTime?: number;
  isManual: boolean;
  takesNoEntries?: boolean;
}

export interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

export interface WalletRotationState {
  config: RotationConfig;
  userId: string;
  profileId?: string;
  rotationInterval: string;
  lastCheckedHour: number;
  lastRotationAt: number;
}

export interface RotationPendingWatcher {
  addedAt: number;
  targetCandleClose: number;
}

export interface CacheMetrics {
  hits: number;
  misses: number;
  preloads: number;
}

export interface WatcherKey {
  walletId: string;
  symbol: string;
  interval: string;
  marketType: MarketType;
}

export const createWatcherId = (key: WatcherKey): string =>
  `${key.walletId}-${key.symbol}-${key.interval}-${key.marketType}`;

export const parseWatcherId = (watcherId: string): WatcherKey | null => {
  const parts = watcherId.split('-');
  if (parts.length < 4) return null;

  const marketType = parts[parts.length - 1] as MarketType;
  const interval = parts[parts.length - 2]!;
  const symbol = parts[parts.length - 3]!;
  const walletId = parts.slice(0, parts.length - 3).join('-');

  return { walletId, symbol, interval, marketType };
};

export const getRotationStateKey = (walletId: string, interval: string): string =>
  `${walletId}:${interval}`;

export interface BtcStreamManagerDeps {
  getCachedConfig: (walletId: string, userId?: string) => Promise<{ useBtcCorrelationFilter: boolean } | null>;
  getActiveWatchers: () => Map<string, ActiveWatcher>;
}

export interface WatcherManagerDeps {
  getCachedConfig: (walletId: string, userId?: string) => Promise<unknown>;
  queueWatcherProcessing: (watcherId: string) => void;
  ensureBtcKlineStream: (walletId: string, userId: string, interval: string, marketType: MarketType) => Promise<void>;
  cleanupBtcKlineStreamIfNeeded: (interval: string, marketType: MarketType) => Promise<void>;
  clearCaches: () => void;
}

export interface SignalProcessorDeps {
  getActiveWatchers: () => Map<string, ActiveWatcher>;
  executeSetupSafe: (
    watcher: ActiveWatcher,
    setup: unknown,
    strategies: unknown[],
    cycleKlines: Kline[],
    logBuffer: unknown,
    choices?: EntryChoices
  ) => Promise<string | null>;
  validateSetupFilters: (
    watcher: ActiveWatcher,
    setup: unknown,
    strategies: unknown[],
    cycleKlines: Kline[],
    logBuffer: unknown
  ) => Promise<boolean>;
  isWatcherRecentlyRotated: (watcherId: string) => boolean;
  getRotationPendingWatcher: (watcherId: string) => RotationPendingWatcher | undefined;
  deleteRotationPendingWatcher: (watcherId: string) => void;
  incrementBarsForOpenTrades: (symbol: string, interval: string, currentPrice: number) => Promise<void>;
  checkAllRotationsOnce: () => Promise<string[]>;
  getConfigCacheStats: () => { size: number; hits: number; misses: number; preloads: number; hitRate: number };
  isWalletPaused: (walletId: string) => boolean;
  pauseWatchersForWallet: (walletId: string, reason: string) => void;
  resumeWatchersForWallet: (walletId: string) => void;
}

export interface FilterValidatorConfig {
  useBtcCorrelationFilter: boolean;
  useFundingFilter: boolean;
  useMtfFilter: boolean;
  useMarketRegimeFilter: boolean;
  useVolumeFilter: boolean;
  useConfluenceScoring: boolean;
  confluenceMinScore: number;
  useStochasticFilter: boolean;
  useStochasticRecoveryFilter: boolean;
  useStochasticHtfFilter: boolean;
  useStochasticRecoveryHtfFilter: boolean;
  useMomentumTimingFilter: boolean;
  useAdxFilter: boolean;
  useTrendFilter: boolean;
  useChoppinessFilter: boolean;
  choppinessThresholdHigh: number;
  choppinessThresholdLow: number;
  choppinessPeriod: number;
  useSessionFilter: boolean;
  sessionStartUtc: number;
  sessionEndUtc: number;
  useBollingerSqueezeFilter: boolean;
  bollingerSqueezeThreshold: number;
  bollingerSqueezePeriod: number;
  bollingerSqueezeStdDev: number;
  useVwapFilter: boolean;
  useSuperTrendFilter: boolean;
  superTrendPeriod: number;
  superTrendMultiplier: number;
  useDirectionFilter: boolean;
  enableLongInBearMarket: boolean;
  enableShortInBullMarket: boolean;
  volumeFilterConfig?: VolumeFilterConfig;
}

export interface HtfKlinesRequest {
  symbol: string;
  interval: string;
  marketType: MarketType;
  exchange: ExchangeId;
}

export interface FilterValidatorDeps {
  getBtcKlines: (interval: string, marketType: MarketType) => Promise<Kline[]>;
  getHtfKlines: (request: HtfKlinesRequest) => Promise<Kline[]>;
  getCachedFundingRate: (symbol: string) => Promise<number | null>;
}

export interface FilterValidationResult {
  passed: boolean;
  filterResults: FilterResults;
  rejectionReason?: string;
  rejectionDetails?: Record<string, unknown>;
}

export interface RotationManagerDeps {
  startWatcher: (
    walletId: string,
    userId: string,
    symbol: string,
    interval: string,
    profileId?: string,
    skipDbPersist?: boolean,
    marketType?: MarketType,
    isManual?: boolean,
    runImmediateCheck?: boolean,
    silent?: boolean,
    targetCandleClose?: number,
    exchange?: ExchangeId
  ) => Promise<void>;
  stopWatcher: (walletId: string, symbol: string, interval: string, marketType: MarketType) => Promise<void>;
  addToProcessingQueue: (watcherIds: string[]) => void;
  getActiveWatchers: () => Map<string, ActiveWatcher>;
}
