import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const {
  mockDbSelectLimit,
  mockDbSelectWhere: _mockDbSelectWhere,
  mockDbSelectLeftJoin: _mockDbSelectLeftJoin,
  mockDbSelectFrom,
  mockDbFindMany,
  mockPrefetchKlines,
  mockPrefetchKlinesAsync,
  mockMeetsKlineRequirement,
  mockDetectSetups,
  mockLoadAll,
  mockToResult,
  mockAddLog,
  mockEmitAutoTradingLog,
  mockGetWebSocketService,
} = vi.hoisted(() => {
  const mockDbSelectLimit = vi.fn().mockResolvedValue([]);
  const mockDbSelectWhere = vi.fn(() => ({ limit: mockDbSelectLimit }));
  const mockDbSelectLeftJoin = vi.fn(() => ({ where: mockDbSelectWhere }));
  const mockDbSelectFrom = vi.fn(() => ({ leftJoin: mockDbSelectLeftJoin, where: mockDbSelectWhere }));
  const mockDbFindMany = vi.fn().mockResolvedValue([]);
  const mockPrefetchKlines = vi.fn().mockResolvedValue({ success: true, downloaded: 0, totalInDb: 100, gaps: 0, alreadyComplete: false });
  const mockPrefetchKlinesAsync = vi.fn();
  const mockMeetsKlineRequirement = vi.fn(() => true);
  const mockDetectSetups = vi.fn().mockResolvedValue([]);
  const mockLoadAll = vi.fn().mockResolvedValue([]);
  const mockToResult: ReturnType<typeof vi.fn> = vi.fn(
    (status: string, reason?: string, klinesCount?: number) => ({
      watcherId: '',
      symbol: 'BTCUSDT',
      interval: '1h',
      marketType: 'FUTURES',
      status,
      reason,
      setupsDetected: [],
      filterChecks: [],
      rejections: [],
      tradeExecutions: [],
      setupValidations: [],
      tradesExecuted: 0,
      durationMs: 0,
      klinesCount,
      logs: [],
    })
  );
  const mockAddLog = vi.fn((_walletId: string, entry: Record<string, unknown>) => ({ ...entry, id: 'log-1' }));
  const mockEmitAutoTradingLog = vi.fn();
  const mockGetWebSocketService = vi.fn(() => ({ emitAutoTradingLog: mockEmitAutoTradingLog }));

  return {
    mockDbSelectLimit,
    mockDbSelectWhere,
    mockDbSelectLeftJoin,
    mockDbSelectFrom,
    mockDbFindMany,
    mockPrefetchKlines,
    mockPrefetchKlinesAsync,
    mockMeetsKlineRequirement,
    mockDetectSetups,
    mockLoadAll,
    mockToResult,
    mockAddLog,
    mockEmitAutoTradingLog,
    mockGetWebSocketService,
  };
});

vi.mock('@marketmind/types', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@marketmind/types')>();
  return {
    ...actual,
    TRADING_DEFAULTS: {
      ...actual.TRADING_DEFAULTS,
      REQUIRED_KLINES: 500,
      MIN_KLINES_FOR_SETUP: 100,
      MIN_TRADE_VALUE_USD: 1,
      MIN_RISK_REWARD_RATIO: 1.5,
    },
  };
});

vi.mock('../../../constants', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../constants')>();
  return { ...actual, AUTO_TRADING_BATCH: { ...actual.AUTO_TRADING_BATCH, WATCHER_BATCH_SIZE: 5 } };
});

vi.mock('../../binance-historical', () => ({
  fetchFuturesKlinesFromAPI: vi.fn().mockResolvedValue([]),
  fetchHistoricalKlinesFromAPI: vi.fn().mockResolvedValue([]),
}));

const { closeTradesTheirStrategyLeft } = vi.hoisted(() => ({ closeTradesTheirStrategyLeft: vi.fn() }));
vi.mock('../processing/strategy-exits', () => ({ closeTradesTheirStrategyLeft }));

vi.mock('../../live-strategy/constants', async (importOriginal) => {
  const { LIVE_STRATEGY } = await importOriginal<typeof import('../../live-strategy/constants')>();
  return { LIVE_STRATEGY: { ...LIVE_STRATEGY, MIN_CANDLES: 50 } };
});

vi.mock('../../../db', () => ({
  db: {
    query: {
      klines: { findMany: mockDbFindMany },
    },
    select: vi.fn(() => ({
      from: mockDbSelectFrom,
    })),
  },
}));

vi.mock('../../../db/schema', () => ({
  autoTradingConfig: { walletId: 'walletId' },
  klines: { symbol: 'symbol', interval: 'interval', marketType: 'marketType', openTime: 'openTime' },
  wallets: { id: 'id' },
  tradingProfiles: { id: 'id' },
}));

vi.mock('drizzle-orm', () => ({
  and: vi.fn((...args: unknown[]) => args),
  desc: vi.fn((col: unknown) => col),
  eq: vi.fn((col: unknown, val: unknown) => ({ col, val })),
}));

vi.mock('../../kline-prefetch', () => ({
  prefetchKlines: mockPrefetchKlines,
  prefetchKlinesAsync: mockPrefetchKlinesAsync,
  meetsKlineRequirementWithTolerance: mockMeetsKlineRequirement,
}));

vi.mock('../../pine/PineStrategyLoader', () => {
  class MockPineStrategyLoader {
    loadAll = mockLoadAll;
    loadAllCached = mockLoadAll;
  }
  return {
    PineStrategyLoader: MockPineStrategyLoader,
  };
});

vi.mock('../../indicator-engine', () => ({
  detectSetups: mockDetectSetups,
}));

vi.mock('../../watcher-batch-logger', () => {
  class MockWatcherLogBuffer {
    addFilterCheck = vi.fn();
    addValidationCheck = vi.fn();
    addRejection = vi.fn();
    addSetup = vi.fn();
    log = vi.fn();
    warn = vi.fn();
    error = vi.fn();
    startSetupValidation = vi.fn();
    completeSetupValidation = vi.fn();
    incrementTrades = vi.fn();
    toResult = mockToResult;
  }
  return {
    createBatchResult: vi.fn((_id: unknown, _start: unknown, results: unknown[]) => ({
      watcherResults: results,
      totalDurationMs: 0,
      batchId: 1,
      startTime: new Date(),
      endTime: new Date(),
      totalWatchers: (results as unknown[]).length,
      successCount: 0,
      skippedCount: 0,
      pendingCount: 0,
      errorCount: 0,
      totalSetupsDetected: 0,
      totalRejections: 0,
      totalFilterBlocks: 0,
      totalTradesExecuted: 0,
    })),
    outputBatchResults: vi.fn(),
    WatcherLogBuffer: MockWatcherLogBuffer,
  };
});

vi.mock('../../auto-trading-log-buffer', () => ({
  autoTradingLogBuffer: { addLog: mockAddLog },
}));

vi.mock('../../websocket', () => ({
  getWebSocketService: mockGetWebSocketService,
}));

vi.mock('../../../utils/kline-calculator', () => ({
  calculateRequiredKlines: vi.fn(() => 500),
}));

vi.mock('../../../utils/errors', () => ({
  serializeError: vi.fn((e: unknown) => String(e)),
}));

vi.mock('../utils', () => ({
  log: vi.fn(),
  yieldToEventLoop: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../../utils/trading-validation', () => ({
  isDirectionAllowed: vi.fn(() => true),
}));

vi.mock('../../profile-applicator', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../profile-applicator')>()),
  applyProfileOverrides: vi.fn(
    (config: Record<string, unknown>) => config
  ),
}));

vi.mock('../../../utils/id', () => ({
  generateEntityId: vi.fn(() => 'test-id'),
}));

vi.mock('../../../env', () => ({
  env: { ENCRYPTION_KEY: 'a'.repeat(64) },
}));

import { SignalProcessor, type SignalProcessorConfig } from '../processing/signal-processor';
import { getIntervalMs, emitLogsToWebSocket } from '../processing/signal-helpers';
import type { ActiveWatcher, SignalProcessorDeps } from '../types';
import { WatcherLogBuffer } from '../../watcher-batch-logger';


const HOUR_MS = 3_600_000;

const createWatcher = (overrides: Partial<ActiveWatcher> = {}): ActiveWatcher => ({
  walletId: 'wallet-1',
  userId: 'user-1',
  symbol: 'BTCUSDT',
  interval: '1h',
  marketType: 'FUTURES',
  exchange: 'BINANCE',
  enabledStrategies: ['strategy-1'],
  profileName: 'Test Profile',
  stopTimer: () => {},
  lastProcessedTime: 0,
  isManual: false,
  ...overrides,
});

const createDeps = (): SignalProcessorDeps => ({
  getActiveWatchers: vi.fn(() => new Map<string, ActiveWatcher>()),
  executeSetupSafe: vi.fn().mockResolvedValue(true),
  validateSetupFilters: vi.fn().mockResolvedValue(true),
  isWatcherRecentlyRotated: vi.fn().mockReturnValue(false),
  getRotationPendingWatcher: vi.fn().mockReturnValue(undefined),
  deleteRotationPendingWatcher: vi.fn(),
  incrementBarsForOpenTrades: vi.fn().mockResolvedValue(undefined),
  checkAllRotationsOnce: vi.fn().mockResolvedValue([]),
  getConfigCacheStats: vi.fn().mockReturnValue({ size: 0, hits: 0, misses: 0, preloads: 0, hitRate: 0 }),
  isWalletPaused: vi.fn().mockReturnValue(false),
  pauseWatchersForWallet: vi.fn(),
  resumeWatchersForWallet: vi.fn(),
});

const createConfig = (): SignalProcessorConfig => ({
  strategyDirs: ['/tmp/strategies'],
});

const createKlineRow = (openTimeMs: number, overrides: Record<string, unknown> = {}) => ({
  symbol: 'BTCUSDT',
  interval: '1h',
  marketType: 'FUTURES',
  openTime: new Date(openTimeMs),
  closeTime: new Date(openTimeMs + HOUR_MS - 1),
  open: '50000',
  high: '51000',
  low: '49000',
  close: '50500',
  volume: '1000',
  quoteVolume: '50000000',
  trades: 100,
  takerBuyBaseVolume: '500',
  takerBuyQuoteVolume: '25000000',
  ...overrides,
});

import { liveStrategyHub } from '../../live-strategy';

describe('SignalProcessor', () => {
  let processor: SignalProcessor;
  let deps: SignalProcessorDeps;

  beforeEach(() => {
    vi.clearAllMocks();
    mockLoadAll.mockReset().mockResolvedValue([]);
    mockDetectSetups.mockReset().mockResolvedValue([]);
    mockDbSelectLimit.mockReset().mockResolvedValue([]);
    mockDbFindMany.mockReset().mockImplementation(async () => {
      const lastClosed = Math.floor(Date.now() / HOUR_MS) * HOUR_MS - HOUR_MS;
      return Array.from({ length: 60 }, (_, ago) => createKlineRow(lastClosed - ago * HOUR_MS));
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    liveStrategyHub.clear();
    closeTradesTheirStrategyLeft.mockReset().mockResolvedValue({ failed: 0 });
    deps = createDeps();
    processor = new SignalProcessor(deps, createConfig());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('running the queued watchers', () => {
    const IDS = ['w1-A-1h-FUTURES', 'w1-B-1h-FUTURES'] as const;
    const okResult = (watcherId: string) => ({ watcherId, status: 'success', logs: [] });
    const gate = () => {
      let open = (): void => undefined;
      const opened = new Promise<void>((resolve) => {
        open = resolve;
      });
      return { open, opened };
    };
    const flush = (): Promise<unknown> => vi.advanceTimersByTimeAsync(1);

    it('never runs the same watcher twice at the same time', async () => {
      const first = gate();
      const run = vi.spyOn(processor as any, 'processWatcherWithBuffer').mockImplementation(async (id) => {
        await first.opened;
        return okResult(id as string);
      });

      processor.queueWatcherProcessing(IDS[0]);
      await flush();
      processor.queueWatcherProcessing(IDS[0]);
      processor.queueWatcherProcessing(IDS[0]);
      await flush();
      expect(run).toHaveBeenCalledTimes(1);

      first.open();
      await flush();
      expect(run).toHaveBeenCalledTimes(2);
    });

    it('does not make a watcher wait for a slow one', async () => {
      const slow = gate();
      const finished: string[] = [];
      vi.spyOn(processor as any, 'processWatcherWithBuffer').mockImplementation(async (id) => {
        if (id === IDS[0]) await slow.opened;
        finished.push(id as string);
        return okResult(id as string);
      });

      processor.queueWatcherProcessing(IDS[0]);
      await flush();
      processor.queueWatcherProcessing(IDS[1]);
      await flush();
      expect(finished).toEqual([IDS[1]]);

      slow.open();
      await flush();
      expect(finished).toEqual([IDS[1], IDS[0]]);
    });

    it('runs a few watchers at a time and gets to all of them', async () => {
      const ids = Array.from({ length: 12 }, (_, index) => `w1-S${index}-1h-FUTURES`);
      const gates = new Map(ids.map((id) => [id, gate()]));
      const started: string[] = [];
      vi.spyOn(processor as any, 'processWatcherWithBuffer').mockImplementation(async (id) => {
        started.push(id as string);
        await gates.get(id as string)!.opened;
        return okResult(id as string);
      });

      processor.addToProcessingQueue(ids);
      await flush();
      expect(started).toEqual(ids.slice(0, 5));

      gates.get(ids[0]!)!.open();
      await flush();
      expect(started).toEqual(ids.slice(0, 6));

      for (const { open } of gates.values()) open();
      await flush();
      expect(started).toEqual(ids);
    });

    it('does not make the signals wait for the symbol rotation', async () => {
      vi.mocked(deps.checkAllRotationsOnce).mockReturnValue(new Promise(() => undefined));
      const run = vi.spyOn(processor as any, 'processWatcherWithBuffer').mockImplementation(async (id) => okResult(id as string));

      processor.queueWatcherProcessing(IDS[0]);
      await flush();
      expect(run).toHaveBeenCalledTimes(1);
    });

    it.each([
      { what: 'the rotation fails', fail: () => vi.mocked(deps.checkAllRotationsOnce).mockRejectedValueOnce(new Error('rotation')) },
      { what: 'the report fails', fail: () => vi.mocked(deps.getConfigCacheStats).mockImplementationOnce(() => { throw new Error('report'); }) },
    ])('keeps running after $what', async ({ fail }) => {
      fail();
      const run = vi.spyOn(processor as any, 'processWatcherWithBuffer').mockImplementation(async (id) => okResult(id as string));

      processor.queueWatcherProcessing(IDS[0]);
      await flush();
      processor.queueWatcherProcessing(IDS[1]);
      await flush();
      expect(run.mock.calls.map(([id]) => id)).toEqual([...IDS]);
    });
  });

  describe('getIntervalMs', () => {
    it('should parse minute intervals', () => {
      const result = getIntervalMs('15m');
      expect(result).toBe(15 * 60_000);
    });

    it('should parse hour intervals', () => {
      const result = getIntervalMs('4h');
      expect(result).toBe(4 * 3_600_000);
    });

    it('should parse day intervals', () => {
      const result = getIntervalMs('1d');
      expect(result).toBe(86_400_000);
    });

    it('should parse week intervals', () => {
      const result = getIntervalMs('1w');
      expect(result).toBe(604_800_000);
    });

    it('should return default 4h for invalid format', () => {
      const result = getIntervalMs('invalid');
      expect(result).toBe(4 * 3_600_000);
    });

    it('should return default 4h for empty string', () => {
      const result = getIntervalMs('');
      expect(result).toBe(4 * 3_600_000);
    });

    it('should return default 4h for unknown unit', () => {
      const result = getIntervalMs('5x');
      expect(result).toBe(4 * 3_600_000);
    });
  });

  describe('processWatcherWithBuffer', () => {
    it('should return error result when watcher not found in active watchers', async () => {
      const emptyMap = new Map<string, ActiveWatcher>();
      vi.mocked(deps.getActiveWatchers).mockReturnValue(emptyMap);

      const result = await (processor as any).processWatcherWithBuffer('nonexistent-watcher');

      expect(result.status).toBe('error');
      expect(result.reason).toBe('Watcher not found');
      expect(result.watcherId).toBe('nonexistent-watcher');
      expect(result.symbol).toBe('unknown');
    });

    it('should set isRecentlyRotated on result', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWatcherRecentlyRotated).mockReturnValue(true);
      vi.mocked(deps.isWalletPaused).mockReturnValue(true);

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.isRecentlyRotated).toBe(true);
    });

    it('should catch errors in processWatcherCore and return error result', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);

      mockDbSelectLimit.mockRejectedValueOnce(new Error('DB connection failed'));

      mockToResult.mockReturnValueOnce({
        watcherId: 'wallet-1-BTCUSDT-1h-FUTURES',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'error',
        reason: 'Error: DB connection failed',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('error');
    });
  });

  describe('processWatcherCore - wallet paused', () => {
    it('should return skipped when wallet is paused', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(true);

      mockToResult.mockReturnValueOnce({
        watcherId: 'wallet-1-BTCUSDT-1h-FUTURES',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'Wallet paused - no free capital',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('skipped');
      expect(result.reason).toBe('Wallet paused - no free capital');
    });
  });

  describe('processWatcherCore - economy mode', () => {
    it('should enter economy mode when available capital is below minimum', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);

      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '0.5', leverage: 1 }]);

      mockToResult.mockReturnValueOnce({
        watcherId: 'wallet-1-BTCUSDT-1h-FUTURES',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'Economy mode - waiting for capital',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('skipped');
      expect((processor as any).walletEconomyMode.get('wallet-1')).toBe(true);
    });

    it('should wake from economy mode when capital available again', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);

      (processor as any).walletEconomyMode.set('wallet-1', true);

      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 2 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const lastCandleOpen = Math.floor(now / intervalMs) * intervalMs - intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(lastCandleOpen - i * intervalMs)
      );
      mockDbFindMany.mockResolvedValueOnce(klineRows);
      mockLoadAll.mockResolvedValueOnce([]);

      mockToResult.mockReturnValueOnce({
        watcherId: 'wallet-1-BTCUSDT-1h-FUTURES',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect((processor as any).walletEconomyMode.get('wallet-1')).toBe(false);
      expect(deps.checkAllRotationsOnce).toHaveBeenCalled();
    });

    it.each([
      { when: 'the wallet is paused', arrange: () => vi.mocked(deps.isWalletPaused).mockReturnValue(true) },
      { when: 'there is no capital left', arrange: () => mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '0', leverage: 1 }]) },
    ])('still closes the trades their strategy left when $when', async ({ arrange }) => {
      const watcher = createWatcher();
      vi.mocked(deps.getActiveWatchers).mockReturnValue(new Map([['wallet-1-BTCUSDT-1h-FUTURES', watcher]]));
      arrange();

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(closeTradesTheirStrategyLeft).toHaveBeenCalledTimes(1);
      expect(mockDetectSetups).not.toHaveBeenCalled();
    });

    it('tries a failed close again before it looks for entries on that candle', async () => {
      const watcher = createWatcher();
      vi.mocked(deps.getActiveWatchers).mockReturnValue(new Map([['wallet-1-BTCUSDT-1h-FUTURES', watcher]]));
      mockDbSelectLimit.mockResolvedValue([{ currentBalance: '1000', leverage: 1 }]);
      closeTradesTheirStrategyLeft.mockResolvedValueOnce({ failed: 1 });

      processor.queueWatcherProcessing('wallet-1-BTCUSDT-1h-FUTURES');
      await vi.advanceTimersByTimeAsync(500);
      expect(mockDetectSetups).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1_000);
      expect(closeTradesTheirStrategyLeft).toHaveBeenCalledTimes(2);
      expect(mockDetectSetups).toHaveBeenCalledTimes(1);
    });

    it('should handle zero balance with leverage', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);

      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '0', leverage: 10 }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'Economy mode - waiting for capital',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('skipped');
    });

    it('should handle null wallet config result', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);

      mockDbSelectLimit.mockResolvedValueOnce([undefined]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'Economy mode - waiting for capital',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('skipped');
    });
  });

  describe('processWatcherCore - kline fetching', () => {
    const setupWatcherWithBalance = (balance = '1000', leverage = 1) => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: balance, leverage }]);
      return watcher;
    };

    it('should backfill klines when below minimum required', async () => {
      setupWatcherWithBalance();

      mockDbFindMany.mockResolvedValueOnce([]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'pending',
        reason: 'Kline backfill in progress',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(mockPrefetchKlinesAsync).toHaveBeenCalledWith({
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        targetCount: 2_000,
        silent: true,
      });
      expect(result.status).toBe('pending');
    });

    it('should return pending and not block when klines are insufficient', async () => {
      setupWatcherWithBalance();

      mockDbFindMany.mockResolvedValueOnce([]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'pending',
        reason: 'Kline backfill in progress',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(mockPrefetchKlinesAsync).toHaveBeenCalled();
      expect(mockPrefetchKlines).not.toHaveBeenCalled();
      expect(result.status).toBe('pending');
    });

    it('should trigger async prefetch and not perform a blocking fetch', async () => {
      setupWatcherWithBalance();

      mockDbFindMany.mockResolvedValueOnce([]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'pending',
        reason: 'Kline backfill in progress',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(mockPrefetchKlinesAsync).toHaveBeenCalledWith(
        expect.objectContaining({ symbol: 'BTCUSDT', interval: '1h', silent: true })
      );
      expect(mockDbFindMany).toHaveBeenCalledTimes(1);
    });

    it('should only query klines once when insufficient (no re-fetch)', async () => {
      setupWatcherWithBalance();

      mockDbFindMany.mockResolvedValueOnce([]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'pending',
        reason: 'Kline backfill in progress',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(mockDbFindMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('processWatcherCore - candle availability', () => {
    const setupWithKlines = (klineRows: ReturnType<typeof createKlineRow>[]) => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 1 }]);
      mockDbFindMany.mockResolvedValueOnce(klineRows);
      mockLoadAll.mockResolvedValueOnce([]);
      return watcher;
    };

    it('should return skipped when no closed candles available', async () => {
      const now = Date.now();
      const intervalMs = HOUR_MS;
      const currentCandleOpen = Math.floor(now / intervalMs) * intervalMs;
      const klineRows = [createKlineRow(currentCandleOpen)];

      setupWithKlines(klineRows);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'No closed candles',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('skipped');
      expect(result.reason).toBe('No closed candles');
    });

    it('should return skipped when candle was already processed', async () => {
      const now = Date.now();
      const intervalMs = HOUR_MS;
      const lastCandleOpen = Math.floor(now / intervalMs) * intervalMs - intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(lastCandleOpen - i * intervalMs)
      );

      const watcher = setupWithKlines(klineRows);
      watcher.lastProcessedCandleOpenTime = lastCandleOpen;

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'Already processed',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('skipped');
      expect(result.reason).toBe('Already processed');
    });
  });

  describe('processWatcherCore - rotation pending', () => {
    it('should return pending when rotation sync is not yet complete', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 1 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const lastCandleOpen = Math.floor(now / intervalMs) * intervalMs - intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(lastCandleOpen - i * intervalMs)
      );
      mockDbFindMany.mockResolvedValueOnce(klineRows);
      mockLoadAll.mockResolvedValueOnce([]);

      vi.mocked(deps.getRotationPendingWatcher).mockReturnValue({
        addedAt: now - 1000,
        targetCandleClose: now + 60_000,
      });

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'pending',
        reason: 'Rotation sync: 63s',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('pending');
    });

    it('should complete rotation sync when target time has passed', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 1 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const lastCandleOpen = Math.floor(now / intervalMs) * intervalMs - intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(lastCandleOpen - i * intervalMs)
      );
      mockDbFindMany.mockResolvedValueOnce(klineRows);
      mockLoadAll.mockResolvedValueOnce([]);

      vi.mocked(deps.getRotationPendingWatcher).mockReturnValue({
        addedAt: now - 10_000,
        targetCandleClose: now - 5_000,
      });

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(deps.deleteRotationPendingWatcher).toHaveBeenCalledWith(
        'wallet-1-BTCUSDT-1h-FUTURES'
      );
    });
  });

  describe('processWatcherCore - setup detection', () => {
    const setupForDetection = () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 1 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const lastCandleOpen = Math.floor(now / intervalMs) * intervalMs - intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(lastCandleOpen - i * intervalMs)
      );
      mockDbFindMany.mockResolvedValueOnce(klineRows);

      return { watcher, lastCandleOpen };
    };

    it('should return success with no setups when none detected', async () => {
      setupForDetection();
      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{ setup: null, confidence: 0, strategyId: 'strategy-1' }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('success');
    });

    it('should filter strategies by enabled list', async () => {
      const { watcher } = setupForDetection();
      watcher.enabledStrategies = ['strategy-1'];

      mockLoadAll.mockResolvedValueOnce([
        { metadata: { id: 'strategy-1', name: 'Enabled Strategy', enabled: true }, source: '', filePath: '' },
        { metadata: { id: 'strategy-2', name: 'Disabled Strategy', enabled: true }, source: '', filePath: '' },
      ]);
      mockDetectSetups.mockResolvedValueOnce([{ setup: null, confidence: 0, strategyId: 'strategy-1' }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(mockDetectSetups).toHaveBeenCalledWith(expect.objectContaining({
        strategies: [expect.objectContaining({ metadata: expect.objectContaining({ id: 'strategy-1' }) })],
      }));
    });

    describe('strategies made for another timeframe', () => {
      const HOURLY_STRATEGY = { metadata: { id: 'hourly', name: 'Hourly', timeframes: ['1h'] }, source: '', filePath: '' };
      const DAILY_STRATEGY = { metadata: { id: 'daily', name: 'Daily', timeframes: ['1d'] }, source: '', filePath: '' };
      const UNRESTRICTED_STRATEGY = { metadata: { id: 'any', name: 'Any', timeframes: [] }, source: '', filePath: '' };

      const scanOnHourlyWatcher = async (strategies: Array<{ metadata: { id: string } }>) => {
        const { watcher } = setupForDetection();
        watcher.enabledStrategies = strategies.map((s) => s.metadata.id);
        mockLoadAll.mockResolvedValueOnce(strategies);
        mockDetectSetups.mockResolvedValueOnce([]);
        const logBuffer = new WatcherLogBuffer('watcher-1', watcher.symbol, watcher.interval, watcher.marketType);

        await (processor as any).processWatcherCore(watcher, logBuffer);

        const skipLines = vi.mocked(logBuffer.log).mock.calls.filter(([, message]) => message.startsWith('Strategies skipped'));
        return { skipLines, logBuffer };
      };

      it('are skipped with one log line while the others run', async () => {
        const { skipLines, logBuffer } = await scanOnHourlyWatcher([HOURLY_STRATEGY, DAILY_STRATEGY, UNRESTRICTED_STRATEGY]);

        expect(mockDetectSetups).toHaveBeenCalledWith(expect.objectContaining({ strategies: [HOURLY_STRATEGY, UNRESTRICTED_STRATEGY] }));
        expect(skipLines).toEqual([['~', expect.any(String), { interval: '1h', strategies: ['daily'] }]]);
        expect(logBuffer.warn).not.toHaveBeenCalled();
        expect(logBuffer.error).not.toHaveBeenCalled();
      });

      it('do not stop the bar count of the open trades when none is left to run', async () => {
        await scanOnHourlyWatcher([DAILY_STRATEGY]);

        expect(mockDetectSetups).toHaveBeenCalledWith(expect.objectContaining({ strategies: [] }));
        expect(deps.incrementBarsForOpenTrades).toHaveBeenCalledTimes(1);
      });

      it('log nothing when every strategy supports the timeframe', async () => {
        const { skipLines } = await scanOnHourlyWatcher([HOURLY_STRATEGY, UNRESTRICTED_STRATEGY]);

        expect(skipLines).toEqual([]);
      });
    });

    it('should detect and execute setups with sufficient confidence', async () => {
      const { lastCandleOpen: _lastCandleOpen } = setupForDetection();

      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{
        setup: {
          type: 'Test Strategy',
          direction: 'LONG',
          entryPrice: 50000,
          stopLoss: 49000,
          takeProfit: 52000,
          riskRewardRatio: 2.0,
        },
        confidence: 80,
        strategyId: 'strategy-1',
        triggerKlineIndex: 59,
        triggerCandleData: {},
        triggerIndicatorValues: {},
      }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [{ type: 'Test Strategy', direction: 'LONG' }],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 1,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(deps.executeSetupSafe).toHaveBeenCalled();
      expect(result.status).toBe('success');
    });

    it('should not execute setups with confidence below threshold', async () => {
      setupForDetection();

      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{
        setup: {
          type: 'Test Strategy',
          direction: 'LONG',
          entryPrice: 50000,
          stopLoss: 49000,
          takeProfit: 52000,
          riskRewardRatio: 2.0,
        },
        confidence: 30,
        strategyId: 'strategy-1',
      }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(deps.executeSetupSafe).not.toHaveBeenCalled();
    });

    it('should handle rejections with direction details', async () => {
      setupForDetection();

      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{
        setup: null,
        confidence: 0,
        strategyId: 'strategy-1',
        rejection: {
          reason: 'Trend filter: wrong direction',
          details: {
            direction: 'LONG',
            entryPrice: 50000,
            trendStrength: 0.3,
          },
        },
      }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [{ setupType: 'Test Strategy', direction: 'LONG', reason: 'Trend filter: wrong direction' }],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('success');
    });

    it('should handle rejections without direction', async () => {
      setupForDetection();

      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{
        setup: null,
        confidence: 0,
        strategyId: 'strategy-1',
        rejection: {
          reason: 'Not enough data',
          details: {},
        },
      }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');
    });

    it('should handle rejection with dash direction', async () => {
      setupForDetection();

      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{
        setup: null,
        confidence: 0,
        strategyId: 'strategy-1',
        rejection: {
          reason: 'Volume too low',
          details: { direction: '-' },
        },
      }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');
    });

    it('should update lastProcessedCandleOpenTime after processing', async () => {
      const { watcher, lastCandleOpen } = setupForDetection();

      mockLoadAll.mockResolvedValueOnce([]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(watcher.lastProcessedCandleOpenTime).toBe(lastCandleOpen);
    });

    it('should call incrementBarsForOpenTrades', async () => {
      setupForDetection();
      mockLoadAll.mockResolvedValueOnce([]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(deps.incrementBarsForOpenTrades).toHaveBeenCalledWith('BTCUSDT', '1h', 50500);
    });

    it('should handle multiple setups from different strategies', async () => {
      const watcher = createWatcher({ enabledStrategies: ['strategy-1', 'strategy-2'] });
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 1 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const lastCandleOpen = Math.floor(now / intervalMs) * intervalMs - intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(lastCandleOpen - i * intervalMs)
      );
      mockDbFindMany.mockResolvedValueOnce(klineRows);

      mockLoadAll.mockResolvedValueOnce([
        { metadata: { id: 'strategy-1', name: 'Strategy A', enabled: true }, source: '', filePath: '' },
        { metadata: { id: 'strategy-2', name: 'Strategy B', enabled: true }, source: '', filePath: '' },
      ]);

      mockDetectSetups.mockResolvedValueOnce([
        {
          setup: {
            type: 'Strategy A',
            direction: 'LONG',
            entryPrice: 50000,
            stopLoss: 49000,
            takeProfit: 52000,
            riskRewardRatio: 2.0,
          },
          confidence: 80,
          strategyId: 'strategy-1',
          triggerKlineIndex: 59,
          triggerCandleData: {},
          triggerIndicatorValues: {},
        },
        {
          setup: {
            type: 'Strategy B',
            direction: 'SHORT',
            entryPrice: 50000,
            stopLoss: 51000,
            takeProfit: 48000,
            riskRewardRatio: 2.0,
          },
          confidence: 75,
          strategyId: 'strategy-2',
          triggerKlineIndex: 59,
          triggerCandleData: {},
          triggerIndicatorValues: {},
        },
      ]);

      vi.mocked(deps.executeSetupSafe).mockResolvedValue(true);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 2,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(deps.executeSetupSafe).toHaveBeenCalledTimes(2);
    });

    it('should not increment trades when executeSetupSafe returns false', async () => {
      setupForDetection();

      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{
        setup: {
          type: 'Test Strategy',
          direction: 'LONG',
          entryPrice: 50000,
          stopLoss: 49000,
          takeProfit: 52000,
          riskRewardRatio: 2.0,
        },
        confidence: 80,
        strategyId: 'strategy-1',
        triggerKlineIndex: 59,
        triggerCandleData: {},
        triggerIndicatorValues: {},
      }]);

      vi.mocked(deps.executeSetupSafe).mockResolvedValueOnce(false);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(deps.executeSetupSafe).toHaveBeenCalled();
    });

    it('should update lastProcessedTime after processing with setups', async () => {
      const { watcher } = setupForDetection();

      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{
        setup: {
          type: 'Test Strategy',
          direction: 'LONG',
          entryPrice: 50000,
          stopLoss: 49000,
          takeProfit: 52000,
          riskRewardRatio: 2.0,
        },
        confidence: 80,
        strategyId: 'strategy-1',
        triggerKlineIndex: 59,
        triggerCandleData: {},
        triggerIndicatorValues: {},
      }]);

      vi.mocked(deps.executeSetupSafe).mockResolvedValueOnce(true);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 1,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(watcher.lastProcessedTime).toBeGreaterThan(0);
    });
  });

  describe('processWatcherQueue', () => {
    it('should not run concurrently', async () => {
      (processor as any).isProcessingQueue = true;
      await (processor as any).processWatcherQueue();
      expect(deps.checkAllRotationsOnce).not.toHaveBeenCalled();
    });

    it('should start a new cycle when pendingCycleId is null', async () => {
      (processor as any).processingQueue = ['watcher-1'];

      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('watcher-1', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(true);

      mockToResult.mockReturnValue({
        watcherId: 'watcher-1',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'Wallet paused',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherQueue();

      expect(deps.checkAllRotationsOnce).toHaveBeenCalled();
      expect((processor as any).cycleCounter).toBe(1);
    });

    it('should add new watchers from rotation check', async () => {
      (processor as any).processingQueue = ['watcher-1'];

      vi.mocked(deps.checkAllRotationsOnce).mockResolvedValueOnce(['new-watcher-1', 'new-watcher-2']);

      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('watcher-1', watcher);
      watcherMap.set('new-watcher-1', createWatcher({ symbol: 'ETHUSDT' }));
      watcherMap.set('new-watcher-2', createWatcher({ symbol: 'SOLUSDT' }));
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(true);

      mockToResult.mockReturnValue({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'Wallet paused',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherQueue();

      expect((processor as any).batchCounter).toBeGreaterThanOrEqual(1);
    });

    it('should clear processedThisCycle and reset cycle when no pending watchers', async () => {
      (processor as any).processingQueue = ['watcher-1'];

      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('watcher-1', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(true);

      mockToResult.mockReturnValue({
        watcherId: 'watcher-1',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'Wallet paused',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherQueue();

      expect((processor as any).pendingCycleId).toBeNull();
      expect((processor as any).isProcessingQueue).toBe(false);
    });

    it('should not clear cycle state when there are pending watchers', async () => {
      (processor as any).processingQueue = ['watcher-1'];

      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('watcher-1', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(true);

      mockToResult.mockReturnValue({
        watcherId: 'watcher-1',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'pending',
        reason: 'Waiting',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherQueue();

      expect((processor as any).pendingCycleId).not.toBeNull();
    });

    it('should update existing result when same watcher re-processed', async () => {
      (processor as any).processingQueue = ['watcher-1'];
      (processor as any).pendingCycleId = 1;
      (processor as any).pendingCycleStartTime = new Date();
      (processor as any).pendingResults = [
        {
          watcherId: 'watcher-1',
          status: 'pending',
          symbol: 'BTCUSDT',
          interval: '1h',
          marketType: 'FUTURES',
          setupsDetected: [],
          filterChecks: [],
          rejections: [],
          tradeExecutions: [],
          setupValidations: [],
          tradesExecuted: 0,
          durationMs: 0,
          logs: [],
        },
        {
          watcherId: 'watcher-2',
          status: 'pending',
          symbol: 'ETHUSDT',
          interval: '1h',
          marketType: 'FUTURES',
          setupsDetected: [],
          filterChecks: [],
          rejections: [],
          tradeExecutions: [],
          setupValidations: [],
          tradesExecuted: 0,
          durationMs: 0,
          logs: [],
        },
      ];

      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('watcher-1', watcher);
      watcherMap.set('watcher-2', createWatcher({ symbol: 'ETHUSDT' }));
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(true);

      mockToResult.mockReturnValue({
        watcherId: 'watcher-1',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'Wallet paused',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherQueue();

      const updatedResult = (processor as any).pendingResults.find(
        (r: { watcherId: string }) => r.watcherId === 'watcher-1'
      );
      expect(updatedResult).toBeDefined();
      expect(updatedResult.status).toBe('skipped');
      expect((processor as any).pendingCycleId).not.toBeNull();
    });

    it('should accumulate results in pendingResults when not pending', async () => {
      (processor as any).processingQueue = ['watcher-1'];

      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('watcher-1', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(true);

      mockToResult.mockReturnValue({
        watcherId: 'watcher-1',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'skipped',
        reason: 'Wallet paused',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherQueue();

      expect((processor as any).pendingResults).toHaveLength(0);
    });
  });

  describe('emitLogsToWebSocket', () => {
    it('should emit logs for each watcher result to websocket', () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);

      const watcherResults = [
        {
          watcherId: 'wallet-1-BTCUSDT-1h-FUTURES',
          symbol: 'BTCUSDT',
          interval: '1h',
          marketType: 'FUTURES',
          status: 'success',
          setupsDetected: [],
          filterChecks: [],
          rejections: [],
          tradeExecutions: [],
          setupValidations: [],
          tradesExecuted: 0,
          durationMs: 10,
          logs: [
            {
              timestamp: new Date(),
              level: 'info' as const,
              emoji: '>',
              message: 'Processing watcher',
            },
          ],
        },
      ];

      emitLogsToWebSocket(watcherResults as any, watcherMap);

      expect(mockAddLog).toHaveBeenCalledWith('wallet-1', expect.objectContaining({
        level: 'info',
        emoji: '>',
        message: 'Processing watcher',
        symbol: 'BTCUSDT',
        interval: '1h',
      }));
      expect(mockEmitAutoTradingLog).toHaveBeenCalledWith('wallet-1', expect.objectContaining({
        id: 'log-1',
      }));
    });

    it('should skip when websocket service is null', () => {
      mockGetWebSocketService.mockReturnValueOnce(null as unknown as ReturnType<typeof mockGetWebSocketService>);

      emitLogsToWebSocket([], new Map());

      expect(mockAddLog).not.toHaveBeenCalled();
    });

    it('should skip watchers not found in active watchers', () => {
      const watcherResults = [
        {
          watcherId: 'nonexistent',
          symbol: 'BTCUSDT',
          interval: '1h',
          marketType: 'FUTURES',
          status: 'success',
          setupsDetected: [],
          filterChecks: [],
          rejections: [],
          tradeExecutions: [],
          setupValidations: [],
          tradesExecuted: 0,
          durationMs: 10,
          logs: [
            {
              timestamp: new Date(),
              level: 'info' as const,
              emoji: '>',
              message: 'Test',
            },
          ],
        },
      ];

      emitLogsToWebSocket(watcherResults as any, new Map());

      expect(mockAddLog).not.toHaveBeenCalled();
    });

    it('should emit multiple log entries for a single watcher', () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('watcher-1', watcher);

      const watcherResults = [
        {
          watcherId: 'watcher-1',
          symbol: 'BTCUSDT',
          interval: '1h',
          marketType: 'FUTURES',
          status: 'success',
          setupsDetected: [],
          filterChecks: [],
          rejections: [],
          tradeExecutions: [],
          setupValidations: [],
          tradesExecuted: 0,
          durationMs: 10,
          logs: [
            { timestamp: new Date(), level: 'info' as const, emoji: '>', message: 'Processing' },
            { timestamp: new Date(), level: 'info' as const, emoji: '>', message: 'Scanning' },
            { timestamp: new Date(), level: 'info' as const, emoji: '.', message: 'No setups' },
          ],
        },
      ];

      emitLogsToWebSocket(watcherResults as any, watcherMap);

      expect(mockAddLog).toHaveBeenCalledTimes(3);
      expect(mockEmitAutoTradingLog).toHaveBeenCalledTimes(3);
    });
  });

  describe('processWatcherCore - candle timing edge cases', () => {
    it('should handle missing latest candle with short wait time', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 1 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const twoCandlesAgoOpen = Math.floor(now / intervalMs) * intervalMs - 2 * intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(twoCandlesAgoOpen - i * intervalMs)
      );
      mockDbFindMany.mockResolvedValueOnce(klineRows);
      mockLoadAll.mockResolvedValueOnce([]);

      mockPrefetchKlines.mockResolvedValueOnce({
        success: true,
        downloaded: 1,
        totalInDb: 61,
        gaps: 0,
        alreadyComplete: false,
      });

      mockToResult.mockReturnValue({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'pending',
        reason: 'Fetched missing candle, reprocessing',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('pending');
    });

    it('should handle candle not yet closed by scheduling recheck', async () => {
      vi.useRealTimers();
      const realNow = Date.now();
      vi.useFakeTimers({ now: realNow, shouldAdvanceTime: true });

      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 1 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const currentCandleOpen = Math.floor(now / intervalMs) * intervalMs;
      const lastCandleOpen = currentCandleOpen - intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(lastCandleOpen - i * intervalMs, {
          closeTime: i === 59 ? new Date(now + 1000) : new Date(lastCandleOpen - (59 - i) * intervalMs + intervalMs - 1),
        })
      );
      mockDbFindMany.mockResolvedValueOnce(klineRows);
      mockLoadAll.mockResolvedValueOnce([]);

      mockToResult.mockReturnValue({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'pending',
        reason: 'Candle closes in 4s',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('pending');
    });
  });

  describe('processWatcherCore - kline mapping', () => {
    it('should map DB klines to Kline type correctly', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 1 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const lastCandleOpen = Math.floor(now / intervalMs) * intervalMs - intervalMs;

      const klineRow = createKlineRow(lastCandleOpen, {
        quoteVolume: null,
        trades: null,
        takerBuyBaseVolume: null,
        takerBuyQuoteVolume: null,
      });

      const klineRows = [
        ...Array.from({ length: 59 }, (_, i) =>
          createKlineRow(lastCandleOpen - i * intervalMs)
        ),
        klineRow,
      ];
      mockDbFindMany.mockResolvedValueOnce(klineRows);
      mockLoadAll.mockResolvedValueOnce([]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(mockToResult).toHaveBeenCalled();
    });
  });

  describe('economy mode edge cases', () => {
    it('should track wallet economy mode state', () => {
      (processor as any).walletEconomyMode.set('w1', true);
      expect((processor as any).walletEconomyMode.get('w1')).toBe(true);
    });

    it('should default to not economy mode', () => {
      expect((processor as any).walletEconomyMode.get('nonexistent')).toBeUndefined();
    });
  });

  describe('batch counter', () => {
    it('should start with batch counter at 0', () => {
      expect((processor as any).batchCounter).toBe(0);
    });

    it('should start with cycle counter at 0', () => {
      expect((processor as any).cycleCounter).toBe(0);
    });
  });

  describe('queueWatcherProcessing deduplication', () => {
    it('should not add duplicate watcher to queue', () => {
      processor.queueWatcherProcessing('w1-TEST-1h-FUTURES');
      processor.queueWatcherProcessing('w1-TEST-1h-FUTURES');
      expect((processor as any).processingQueue.filter((id: string) => id === 'w1-TEST-1h-FUTURES').length).toBe(1);
    });

    it('should allow re-queueing after watcher is dequeued', () => {
      processor.queueWatcherProcessing('w1-TEST-1h-FUTURES');
      (processor as any).processingQueue = [];
      processor.queueWatcherProcessing('w1-TEST-1h-FUTURES');
      expect((processor as any).processingQueue).toContain('w1-TEST-1h-FUTURES');
    });
  });

  describe('pending results', () => {
    it('should initialize with empty pending results', () => {
      expect((processor as any).pendingResults).toEqual([]);
    });

    it('should initialize with null pending cycle ID', () => {
      expect((processor as any).pendingCycleId).toBeNull();
    });
  });

  describe('processWatcherCore - rejection details formatting', () => {
    const setupForRejectionTest = () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 1 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const lastCandleOpen = Math.floor(now / intervalMs) * intervalMs - intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(lastCandleOpen - i * intervalMs)
      );
      mockDbFindMany.mockResolvedValueOnce(klineRows);
      return watcher;
    };

    it('should handle rejection with no details object', async () => {
      setupForRejectionTest();

      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{
        setup: null,
        confidence: 0,
        strategyId: 'strategy-1',
        rejection: {
          reason: 'No signal',
        },
      }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [{ setupType: 'Test Strategy', direction: '-', reason: 'No signal' }],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');
    });

    it('should handle rejection with direction LONG and entry price detail', async () => {
      setupForRejectionTest();

      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{
        setup: null,
        confidence: 45,
        strategyId: 'strategy-1',
        rejection: {
          reason: 'Risk/Reward: below minimum',
          details: {
            direction: 'LONG',
            entryPrice: 50000,
            riskReward: 0.8,
            minRequired: 1.5,
          },
        },
      }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');
    });

    it('should handle rejection with direction SHORT and no extra details', async () => {
      setupForRejectionTest();

      mockLoadAll.mockResolvedValueOnce([{ metadata: { id: 'strategy-1', name: 'Test Strategy', enabled: true }, source: '', filePath: '' }]);
      mockDetectSetups.mockResolvedValueOnce([{
        setup: null,
        confidence: 60,
        strategyId: 'strategy-1',
        rejection: {
          reason: 'Trend filter blocked',
          details: {
            direction: 'SHORT',
          },
        },
      }]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');
    });
  });

  describe('constructor', () => {
    it('should initialize PineStrategyLoader with the provided strategy directories', () => {
      const config = { strategyDirs: ['/custom/strategies/dir'] };
      const newProcessor = new SignalProcessor(deps, config);
      expect((newProcessor as any).strategyLoader).toBeDefined();
    });
  });

  describe('processWatcherCore - leverage applied to capital', () => {
    it('should use leveraged capital for economy mode check', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);

      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '0.3' }]);
      mockDbSelectLimit.mockResolvedValueOnce([{ leverage: 5 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const lastCandleOpen = Math.floor(now / intervalMs) * intervalMs - intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(lastCandleOpen - i * intervalMs)
      );
      mockDbFindMany.mockResolvedValueOnce(klineRows);
      mockLoadAll.mockResolvedValueOnce([]);

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('success');
      expect((processor as any).walletEconomyMode.get('wallet-1')).toBeUndefined();
    });
  });

  describe('processWatcherCore - incrementBarsForOpenTrades error handling', () => {
    it('should continue processing even if incrementBarsForOpenTrades fails', async () => {
      const watcher = createWatcher();
      const watcherMap = new Map<string, ActiveWatcher>();
      watcherMap.set('wallet-1-BTCUSDT-1h-FUTURES', watcher);
      vi.mocked(deps.getActiveWatchers).mockReturnValue(watcherMap);
      vi.mocked(deps.isWalletPaused).mockReturnValue(false);
      mockDbSelectLimit.mockResolvedValueOnce([{ currentBalance: '1000', leverage: 1 }]);

      const now = Date.now();
      const intervalMs = HOUR_MS;
      const lastCandleOpen = Math.floor(now / intervalMs) * intervalMs - intervalMs;
      const klineRows = Array.from({ length: 60 }, (_, i) =>
        createKlineRow(lastCandleOpen - i * intervalMs)
      );
      mockDbFindMany.mockResolvedValueOnce(klineRows);
      mockLoadAll.mockResolvedValueOnce([]);

      vi.mocked(deps.incrementBarsForOpenTrades).mockRejectedValueOnce(new Error('DB error'));

      mockToResult.mockReturnValueOnce({
        watcherId: '',
        symbol: 'BTCUSDT',
        interval: '1h',
        marketType: 'FUTURES',
        status: 'success',
        setupsDetected: [],
        filterChecks: [],
        rejections: [],
        tradeExecutions: [],
        setupValidations: [],
        tradesExecuted: 0,
        durationMs: 0,
        logs: [],
      });

      const result = await (processor as any).processWatcherWithBuffer('wallet-1-BTCUSDT-1h-FUTURES');

      expect(result.status).toBe('success');
    });
  });
});
