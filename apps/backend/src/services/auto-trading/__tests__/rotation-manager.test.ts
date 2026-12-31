import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { MarketType } from '@marketmind/types';

vi.mock('@marketmind/types', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@marketmind/types')>();
  return {
    ...actual,
    TRADING_DEFAULTS: { REQUIRED_KLINES: 500, POSITION_SIZE_PERCENT: 5 },
    AUTO_TRADING_CONFIG: { TARGET_COUNT: { MIN: 1, MAX: 100, DEFAULT: 10 }, MAX_WATCHERS_PER_WALLET: 20 },
  };
});

vi.mock('../../../constants', () => ({
  AUTO_TRADING_ROTATION: {
    MIN_PREPARATION_TIME_MS: 30_000,
    MIN_ANTICIPATION_MS: 5000,
    MAX_ANTICIPATION_MS: 60_000,
  },
  AUTO_TRADING_TIMING: {
    ANTICIPATION_CHECK_INTERVAL_MS: 15_000,
    CANDLE_CLOSE_SAFETY_BUFFER_MS: 3000,
  },
  INTERVAL_MS: { '1h': 3_600_000, '4h': 14_400_000, '15m': 900_000 },
  TIME_MS: { MINUTE: 60_000, HOUR: 3_600_000 },
}));

const mockDbSelect = vi.fn();
const mockDbInsert = vi.fn();
const mockDbDelete = vi.fn();

vi.mock('../../../db', () => ({
  db: {
    select: (...args: unknown[]) => mockDbSelect(...args),
    insert: (...args: unknown[]) => mockDbInsert(...args),
    delete: (...args: unknown[]) => mockDbDelete(...args),
  },
}));

vi.mock('../../../db/schema', () => ({
  activeWatchers: { walletId: 'walletId', symbol: 'symbol', isManual: 'isManual' },
}));

vi.mock('drizzle-orm', () => ({
  and: vi.fn((...args: unknown[]) => args),
  eq: vi.fn((col: unknown, val: unknown) => ({ col, val })),
}));

vi.mock('../../../utils/profile-transformers', () => ({
  parseDynamicSymbolExcluded: vi.fn((val: string | null) => {
    if (!val) return [];
    try { return JSON.parse(val); } catch { return []; }
  }),
}));

vi.mock('../../../utils/errors', () => ({
  serializeError: vi.fn((e: unknown) => String(e)),
}));

const mockExecuteRotation = vi.fn();
vi.mock('../dynamic-symbol-rotation', () => ({
  getDynamicSymbolRotationService: vi.fn(() => ({
    executeRotation: mockExecuteRotation,
    getTopSymbols: vi.fn().mockResolvedValue([]),
  })),
}));

const storedSettings = {
  useDynamicSymbolSelection: true, enableAutoRotation: true, dynamicSymbolRotationInterval: '1h', dynamicSymbolExcluded: null,
};
const mockLoadRotationSettings = vi.fn(async (target: object): Promise<object> => ({ ...storedSettings, ...target }));
vi.mock('../rotation/rotation-settings', () => ({
  loadRotationSettings: (target: object) => mockLoadRotationSettings(target),
}));

const mockForceCheckSymbol = vi.fn().mockResolvedValue({ gapsFilled: 0, corruptedFixed: 0 });
vi.mock('../../kline-maintenance', () => ({
  getKlineMaintenance: vi.fn(() => ({
    forceCheckSymbol: mockForceCheckSymbol,
  })),
}));

const mockPrefetchKlines = vi.fn().mockResolvedValue({
  success: true,
  downloaded: 500,
  totalInDb: 500,
  gaps: 0,
  alreadyComplete: false,
  error: null,
});
vi.mock('../../klines/kline-prefetch', () => ({
  prefetchKlines: (...args: unknown[]) => mockPrefetchKlines(...args),
}));

vi.mock('../utils', () => ({
  log: vi.fn(),
  getCandleCloseTime: vi.fn((interval: string, ts?: number) => {
    const now = ts ?? Date.now();
    const map: Record<string, number> = { '1h': 3_600_000, '4h': 14_400_000, '15m': 900_000 };
    const ms = map[interval] ?? 3_600_000;
    return Math.ceil(now / ms) * ms;
  }),
  getRotationAnticipationMs: vi.fn(() => 30_000),
}));

import { RotationManager } from '../rotation/rotation-manager';
import type { ActiveWatcher, RotationManagerDeps } from '../types';
import type { RotationResult } from '../dynamic-symbol-rotation';

const createRotationResult = (overrides: Partial<RotationResult> = {}): RotationResult => ({
  added: [],
  removed: [],
  kept: [],
  keptForTheirTrade: [],
  targetLimit: 5,
  skippedInsufficientKlines: [],
  skippedInsufficientCapital: [],
  skippedTrend: [],
  timestamp: new Date(),
  ...overrides,
});

const createDeps = (): RotationManagerDeps => ({
  startWatcher: vi.fn(),
  stopWatcher: vi.fn(),
  addToProcessingQueue: vi.fn(),
  getActiveWatchers: vi.fn(() => new Map()),
});

const setupChainedDbSelect = (results: unknown[] = []) => {
  const limitMock = vi.fn().mockResolvedValue(results);
  const whereResult = Object.assign(Promise.resolve(results), { limit: limitMock });
  const whereMock = vi.fn(() => whereResult);
  const fromMock = vi.fn(() => ({ where: whereMock }));
  mockDbSelect.mockReturnValue({ from: fromMock });
  return { fromMock, whereMock, limitMock };
};

describe('RotationManager', () => {
  let manager: RotationManager;
  let deps: RotationManagerDeps;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    deps = createDeps();
    manager = new RotationManager(deps);
    setupChainedDbSelect([]);
  });

  afterEach(() => {
    manager.stopAnticipationTimer();
    vi.useRealTimers();
  });

  describe('getRotationPendingWatcher', () => {
    it('should return undefined for non-existent watcher', () => {
      expect(manager.getRotationPendingWatcher('nonexistent')).toBeUndefined();
    });

    it('should return pending watcher when set', () => {
      const pending = { addedAt: 1000, targetCandleClose: 2000 };
      (manager as any).rotationPendingWatchers.set('w1', pending);
      expect(manager.getRotationPendingWatcher('w1')).toEqual(pending);
    });
  });

  describe('deleteRotationPendingWatcher', () => {
    it('should remove pending watcher', () => {
      (manager as any).rotationPendingWatchers.set('w1', { addedAt: 1000, targetCandleClose: 2000 });
      manager.deleteRotationPendingWatcher('w1');
      expect(manager.getRotationPendingWatcher('w1')).toBeUndefined();
    });

    it('should not throw for non-existent key', () => {
      expect(() => manager.deleteRotationPendingWatcher('nonexistent')).not.toThrow();
    });
  });

  describe('isWatcherRecentlyRotated', () => {
    it('should return false for non-existent watcher', () => {
      expect(manager.isWatcherRecentlyRotated('w1')).toBe(false);
    });

    it('should return true for recently rotated watcher', () => {
      (manager as any).recentlyRotatedWatchers.set('w1', Date.now());
      expect(manager.isWatcherRecentlyRotated('w1')).toBe(true);
    });

    it('should return false and clean up expired entries', () => {
      (manager as any).recentlyRotatedWatchers.set('w1', Date.now());
      vi.advanceTimersByTime(2 * 3_600_000 + 1);
      expect(manager.isWatcherRecentlyRotated('w1')).toBe(false);
      expect((manager as any).recentlyRotatedWatchers.has('w1')).toBe(false);
    });

    it('should return true when just under the expiry threshold', () => {
      (manager as any).recentlyRotatedWatchers.set('w1', Date.now());
      vi.advanceTimersByTime(2 * 3_600_000 - 1);
      expect(manager.isWatcherRecentlyRotated('w1')).toBe(true);
    });
  });

  describe('startAnticipationTimer', () => {
    it('should start the anticipation timer', () => {
      manager.startAnticipationTimer();
      expect((manager as any).anticipationCheckIntervalId).not.toBeNull();
    });

    it('should not start duplicate timer', () => {
      manager.startAnticipationTimer();
      const firstId = (manager as any).anticipationCheckIntervalId;
      manager.startAnticipationTimer();
      expect((manager as any).anticipationCheckIntervalId).toBe(firstId);
    });
  });

  describe('stopAnticipationTimer', () => {
    it('should stop the anticipation timer', () => {
      manager.startAnticipationTimer();
      manager.stopAnticipationTimer();
      expect((manager as any).anticipationCheckIntervalId).toBeNull();
    });

    it('should be safe to call when no timer is running', () => {
      expect(() => manager.stopAnticipationTimer()).not.toThrow();
    });
  });

  describe('isRotationActive', () => {
    it('should return false when no rotation states exist', () => {
      expect(manager.isRotationActive('wallet-1')).toBe(false);
    });

    it('should return true when rotation state exists for wallet', () => {
      (manager as any).rotationStates.set('wallet-1:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-1',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });
      expect(manager.isRotationActive('wallet-1')).toBe(true);
    });

    it('should return false for a different wallet', () => {
      (manager as any).rotationStates.set('wallet-1:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-1',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });
      expect(manager.isRotationActive('wallet-2')).toBe(false);
    });
  });

  describe('getNextRotationTime', () => {
    it('should return null when no rotation states exist', () => {
      expect(manager.getNextRotationTime('wallet-1')).toBeNull();
    });

    it('should return next rotation time for active wallet', () => {
      (manager as any).rotationStates.set('wallet-1:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-1',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });
      const result = manager.getNextRotationTime('wallet-1');
      expect(result).toBeInstanceOf(Date);
    });

    it('should return earliest time when multiple intervals exist', () => {
      (manager as any).rotationStates.set('wallet-1:4h', {
        config: { enabled: true, limit: 5, interval: '4h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-1',
        rotationInterval: '4h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });
      (manager as any).rotationStates.set('wallet-1:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-1',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });
      const result = manager.getNextRotationTime('wallet-1');
      expect(result).toBeInstanceOf(Date);
    });
  });

  describe('getRotationConfig', () => {
    it('should return null when no rotation states exist', () => {
      expect(manager.getRotationConfig('wallet-1')).toBeNull();
    });

    it('should return config for active wallet', () => {
      const config = { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' as MarketType };
      (manager as any).rotationStates.set('wallet-1:1h', {
        config,
        userId: 'user-1',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });
      expect(manager.getRotationConfig('wallet-1')).toEqual(config);
    });
  });

  describe('getRotationCycles', () => {
    it('should return empty array when no rotation states exist', () => {
      expect(manager.getRotationCycles('wallet-1')).toEqual([]);
    });

    it('should return sorted cycles for wallet', () => {
      const config1h = { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' as MarketType };
      const config4h = { enabled: true, limit: 5, interval: '4h', excludedSymbols: [], marketType: 'FUTURES' as MarketType };

      (manager as any).rotationStates.set('wallet-1:4h', {
        config: config4h,
        userId: 'user-1',
        rotationInterval: '4h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });
      (manager as any).rotationStates.set('wallet-1:1h', {
        config: config1h,
        userId: 'user-1',
        rotationInterval: '4h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });

      const cycles = manager.getRotationCycles('wallet-1');
      expect(cycles).toHaveLength(2);
      expect(cycles[0]!.nextRotation.getTime()).toBeLessThanOrEqual(cycles[1]!.nextRotation.getTime());
    });

    it('should not include cycles from other wallets', () => {
      (manager as any).rotationStates.set('wallet-2:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-2',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });
      expect(manager.getRotationCycles('wallet-1')).toEqual([]);
    });
  });

  describe('applyRotationWithQueue', () => {
    it('stops the entries of a coin kept for its trade, and takes them again when it is back in the ranking', async () => {
      const watcherOf = (symbol: string, changes = {}) => ({ walletId: 'wallet-1', symbol, interval: '1h', marketType: 'FUTURES', isManual: false, ...changes }) as unknown as ActiveWatcher;
      const [kept, other, byHand] = [watcherOf('ETHUSDT'), watcherOf('BTCUSDT'), watcherOf('ETHUSDT', { isManual: true })] as const;
      (deps.getActiveWatchers as ReturnType<typeof vi.fn>).mockReturnValue(new Map([['a', kept], ['b', other], ['c', byHand]]));

      await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result: createRotationResult({ keptForTheirTrade: ['ETHUSDT'] }),
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });
      expect([kept, other, byHand].map(({ takesNoEntries }) => takesNoEntries ?? false)).toEqual([true, false, false]);

      await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result: createRotationResult(),
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });
      expect(kept.takesNoEntries).toBe(false);
    });

    it('should stop watchers for removed symbols', async () => {
      const result = createRotationResult({ removed: ['BTCUSDT', 'ETHUSDT'] });
      await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });

      expect(deps.stopWatcher).toHaveBeenCalledTimes(2);
      expect(deps.stopWatcher).toHaveBeenCalledWith('wallet-1', 'BTCUSDT', '1h', 'FUTURES');
      expect(deps.stopWatcher).toHaveBeenCalledWith('wallet-1', 'ETHUSDT', '1h', 'FUTURES');
    });

    it('should start watchers for added symbols that do not exist', async () => {
      const result = createRotationResult({ added: ['SOLUSDT'] });
      (deps.getActiveWatchers as ReturnType<typeof vi.fn>).mockReturnValue(new Map());

      await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });

      expect(deps.startWatcher).toHaveBeenCalledTimes(1);
      expect(deps.addToProcessingQueue).toHaveBeenCalledWith(['wallet-1-SOLUSDT-1h-FUTURES']);
    });

    it('should skip adding symbols with existing active watchers', async () => {
      const activeWatchers = new Map();
      activeWatchers.set('wallet-1-ETHUSDT-1h-FUTURES', { symbol: 'ETHUSDT' });
      (deps.getActiveWatchers as ReturnType<typeof vi.fn>).mockReturnValue(activeWatchers);

      const result = createRotationResult({ added: ['ETHUSDT'] });
      await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });

      expect(deps.startWatcher).not.toHaveBeenCalled();
      expect(mockPrefetchKlines).not.toHaveBeenCalled();
    });

    it('should prefetch klines for new symbols', async () => {
      const result = createRotationResult({ added: ['SOLUSDT', 'AVAXUSDT'] });
      (deps.getActiveWatchers as ReturnType<typeof vi.fn>).mockReturnValue(new Map());

      await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });

      expect(mockPrefetchKlines).toHaveBeenCalledTimes(2);
      expect(mockForceCheckSymbol).toHaveBeenCalledTimes(2);
    });

    it('should set pending watcher with targetCandleClose', async () => {
      const result = createRotationResult({ added: ['SOLUSDT'] });
      (deps.getActiveWatchers as ReturnType<typeof vi.fn>).mockReturnValue(new Map());

      const targetCandleClose = Date.now() + 60_000;
      await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
        targetCandleClose,
      });

      const pending = manager.getRotationPendingWatcher('wallet-1-SOLUSDT-1h-FUTURES');
      expect(pending).toBeDefined();
      expect(pending!.targetCandleClose).toBe(targetCandleClose);
    });

    it('should not set pending watcher when no targetCandleClose', async () => {
      const result = createRotationResult({ added: ['SOLUSDT'] });
      (deps.getActiveWatchers as ReturnType<typeof vi.fn>).mockReturnValue(new Map());

      await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });

      const pending = manager.getRotationPendingWatcher('wallet-1-SOLUSDT-1h-FUTURES');
      expect(pending).toBeUndefined();
    });

    it('should mark added watchers as recently rotated', async () => {
      const result = createRotationResult({ added: ['SOLUSDT'] });
      (deps.getActiveWatchers as ReturnType<typeof vi.fn>).mockReturnValue(new Map());

      await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });

      expect(manager.isWatcherRecentlyRotated('wallet-1-SOLUSDT-1h-FUTURES')).toBe(true);
    });

    it('should return added watcher IDs', async () => {
      const result = createRotationResult({ added: ['SOLUSDT', 'AVAXUSDT'] });
      (deps.getActiveWatchers as ReturnType<typeof vi.fn>).mockReturnValue(new Map());

      const addedIds = await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });

      expect(addedIds).toEqual(['wallet-1-SOLUSDT-1h-FUTURES', 'wallet-1-AVAXUSDT-1h-FUTURES']);
    });

    it('should use default marketType FUTURES when not specified', async () => {
      const result = createRotationResult({ added: ['SOLUSDT'] });
      (deps.getActiveWatchers as ReturnType<typeof vi.fn>).mockReturnValue(new Map());

      const addedIds = await manager.applyRotationWithQueue({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
      });

      expect(addedIds).toEqual(['wallet-1-SOLUSDT-1h-FUTURES']);
    });
  });

  describe('applyRotation', () => {
    it('should remove only non-manual watchers', async () => {
      setupChainedDbSelect([{ walletId: 'wallet-1', symbol: 'BTCUSDT', isManual: false }]);
      const result = createRotationResult({ removed: ['BTCUSDT'] });

      await manager.applyRotation({ walletId: 'wallet-1', userId: 'user-1', result, interval: '1h', profileId: 'profile-1', marketType: 'FUTURES' });
      expect(deps.stopWatcher).toHaveBeenCalledWith('wallet-1', 'BTCUSDT', '1h', 'FUTURES');
    });

    it('should not stop watcher if no matching db record found', async () => {
      setupChainedDbSelect([]);
      const result = createRotationResult({ removed: ['BTCUSDT'] });

      await manager.applyRotation({ walletId: 'wallet-1', userId: 'user-1', result, interval: '1h', profileId: 'profile-1', marketType: 'FUTURES' });
      expect(deps.stopWatcher).not.toHaveBeenCalled();
    });

    it('should add watchers for symbols not already in DB', async () => {
      mockDbSelect.mockImplementation(() => {
        const results: unknown[] = [];
        const limitMock = vi.fn().mockResolvedValue(results);
        const whereMock = vi.fn(() => ({ limit: limitMock }));
        const fromMock = vi.fn(() => ({ where: whereMock }));
        return { from: fromMock };
      });

      const result = createRotationResult({ added: ['SOLUSDT'] });
      const addedIds = await manager.applyRotation({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });

      expect(deps.startWatcher).toHaveBeenCalledTimes(1);
      expect(addedIds).toEqual(['wallet-1-SOLUSDT-1h-FUTURES']);
    });

    it('should skip adding symbols that already have watchers in DB', async () => {
      mockDbSelect.mockImplementation(() => {
        const limitMock = vi.fn().mockResolvedValue([{ walletId: 'wallet-1', symbol: 'SOLUSDT' }]);
        const whereMock = vi.fn(() => ({ limit: limitMock }));
        const fromMock = vi.fn(() => ({ where: whereMock }));
        return { from: fromMock };
      });

      const result = createRotationResult({ added: ['SOLUSDT'] });
      const addedIds = await manager.applyRotation({
        walletId: 'wallet-1',
        userId: 'user-1',
        result,
        interval: '1h',
        profileId: 'profile-1',
        marketType: 'FUTURES',
      });

      expect(deps.startWatcher).not.toHaveBeenCalled();
      expect(addedIds).toEqual([]);
    });

    it('should prefetch klines and validate for new symbols', async () => {
      mockDbSelect.mockImplementation(() => {
        const limitMock = vi.fn().mockResolvedValue([]);
        const whereMock = vi.fn(() => ({ limit: limitMock }));
        const fromMock = vi.fn(() => ({ where: whereMock }));
        return { from: fromMock };
      });

      mockForceCheckSymbol.mockResolvedValue({ gapsFilled: 2, corruptedFixed: 1 });

      const result = createRotationResult({ added: ['SOLUSDT'] });
      await manager.applyRotation({ walletId: 'wallet-1', userId: 'user-1', result, interval: '1h', profileId: 'profile-1', marketType: 'FUTURES' });

      expect(mockPrefetchKlines).toHaveBeenCalled();
      expect(mockForceCheckSymbol).toHaveBeenCalled();
    });
  });

  describe('startDynamicRotation', () => {
    it('should return early when dynamic symbol selection is disabled', async () => {
      await manager.startDynamicRotation('wallet-1', 'user-1', {
        useDynamicSymbolSelection: false,
        dynamicSymbolRotationInterval: '1h',
        enableAutoRotation: true,
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
      });

      expect(mockExecuteRotation).not.toHaveBeenCalled();
    });

    it('should execute initial rotation and set up state', async () => {
      mockExecuteRotation.mockResolvedValue(createRotationResult({ added: ['ETHUSDT'] }));
      mockDbSelect.mockImplementation(() => {
        const limitMock = vi.fn().mockResolvedValue([]);
        const whereMock = vi.fn(() => ({ limit: limitMock }));
        const fromMock = vi.fn(() => ({ where: whereMock }));
        return { from: fromMock };
      });

      await manager.startDynamicRotation('wallet-1', 'user-1', {
        useDynamicSymbolSelection: true,
        dynamicSymbolRotationInterval: '1h',
        enableAutoRotation: true,
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
      });

      expect(mockExecuteRotation).toHaveBeenCalled();
      expect(manager.isRotationActive('wallet-1')).toBe(true);
    });

    it('should start anticipation timer when auto rotation is enabled', async () => {
      mockExecuteRotation.mockResolvedValue(createRotationResult());

      await manager.startDynamicRotation('wallet-1', 'user-1', {
        useDynamicSymbolSelection: true,
        dynamicSymbolRotationInterval: '1h',
        enableAutoRotation: true,
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
      });

      expect((manager as any).anticipationCheckIntervalId).not.toBeNull();
    });

    it('keeps the rotation registered when auto rotation is disabled, so it can be switched on later', async () => {
      mockExecuteRotation.mockResolvedValue(createRotationResult());

      await manager.startDynamicRotation('wallet-1', 'user-1', {
        useDynamicSymbolSelection: true,
        dynamicSymbolRotationInterval: '1h',
        enableAutoRotation: false,
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
      });

      expect(manager.isRotationActive('wallet-1')).toBe(true);
    });

    it('passes the value of the orders on to the rotation', async () => {
      mockExecuteRotation.mockResolvedValue(createRotationResult());

      await manager.startDynamicRotation('wallet-1', 'user-1', {
        useDynamicSymbolSelection: true,
        dynamicSymbolRotationInterval: '1h',
        enableAutoRotation: true,
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
        orderBudget: { walletBalance: 10000, positionSizePercent: 20 },
      });

      expect(mockExecuteRotation).toHaveBeenCalledWith(
        'wallet-1',
        'user-1',
        expect.objectContaining({
          orderBudget: { walletBalance: 10000, positionSizePercent: 20 },
        })
      );
    });

    it('does not filter by order value when the wallet balance is unknown', async () => {
      mockExecuteRotation.mockResolvedValue(createRotationResult());

      await manager.startDynamicRotation('wallet-1', 'user-1', {
        useDynamicSymbolSelection: true,
        dynamicSymbolRotationInterval: '1h',
        enableAutoRotation: true,
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
      });

      expect(mockExecuteRotation).toHaveBeenCalledWith(
        'wallet-1',
        'user-1',
        expect.objectContaining({
          orderBudget: undefined,
        })
      );
    });

    it('should add new watcher IDs to processing queue', async () => {
      mockExecuteRotation.mockResolvedValue(createRotationResult({ added: ['SOLUSDT'] }));
      mockDbSelect.mockImplementation(() => {
        const limitMock = vi.fn().mockResolvedValue([]);
        const whereMock = vi.fn(() => ({ limit: limitMock }));
        const fromMock = vi.fn(() => ({ where: whereMock }));
        return { from: fromMock };
      });

      await manager.startDynamicRotation('wallet-1', 'user-1', {
        useDynamicSymbolSelection: true,
        dynamicSymbolRotationInterval: '1h',
        enableAutoRotation: true,
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
      });

      expect(deps.addToProcessingQueue).toHaveBeenCalled();
    });
  });

  describe('stopDynamicRotation', () => {
    it('should return early when no rotation state exists for wallet', async () => {
      await manager.stopDynamicRotation('wallet-1');
      expect(deps.stopWatcher).not.toHaveBeenCalled();
    });

    it('should remove rotation states for wallet', async () => {
      (manager as any).rotationStates.set('wallet-1:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-1',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });

      setupChainedDbSelect([]);

      await manager.stopDynamicRotation('wallet-1');
      expect(manager.isRotationActive('wallet-1')).toBe(false);
    });

    it('should stop anticipation timer when last rotation state is removed', async () => {
      manager.startAnticipationTimer();
      (manager as any).rotationStates.set('wallet-1:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-1',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });

      setupChainedDbSelect([]);

      await manager.stopDynamicRotation('wallet-1');
      expect((manager as any).anticipationCheckIntervalId).toBeNull();
    });

    it('should not stop anticipation timer when other wallets still have rotations', async () => {
      manager.startAnticipationTimer();
      (manager as any).rotationStates.set('wallet-1:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-1',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });
      (manager as any).rotationStates.set('wallet-2:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-2',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });

      setupChainedDbSelect([]);

      await manager.stopDynamicRotation('wallet-1');
      expect((manager as any).anticipationCheckIntervalId).not.toBeNull();
    });

    it('should stop dynamic watchers when stopDynamicWatchers is true', async () => {
      (manager as any).rotationStates.set('wallet-1:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-1',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });

      const dynamicWatchers = [
        { walletId: 'wallet-1', symbol: 'ETHUSDT', interval: '1h', marketType: 'FUTURES' },
        { walletId: 'wallet-1', symbol: 'SOLUSDT', interval: '1h', marketType: 'FUTURES' },
      ];

      const whereMock = vi.fn().mockResolvedValue(dynamicWatchers);
      const fromMock = vi.fn(() => ({ where: whereMock }));
      mockDbSelect.mockReturnValue({ from: fromMock });

      await manager.stopDynamicRotation('wallet-1', true);
      expect(deps.stopWatcher).toHaveBeenCalledTimes(2);
    });

    it('should not stop watchers when stopDynamicWatchers is false', async () => {
      (manager as any).rotationStates.set('wallet-1:1h', {
        config: { enabled: true, limit: 5, interval: '1h', excludedSymbols: [], marketType: 'FUTURES' },
        userId: 'user-1',
        rotationInterval: '1h',
        lastCheckedHour: 0,
        lastRotationAt: 0,
      });

      await manager.stopDynamicRotation('wallet-1', false);
      expect(deps.stopWatcher).not.toHaveBeenCalled();
    });
  });

  describe('triggerManualRotation', () => {
    it('should execute rotation and return result', async () => {
      const rotationResult = createRotationResult({ added: ['SOLUSDT'], removed: ['BTCUSDT'] });
      mockExecuteRotation.mockResolvedValue(rotationResult);

      mockDbSelect.mockImplementation(() => {
        const limitMock = vi.fn().mockResolvedValue([]);
        const whereMock = vi.fn(() => ({ limit: limitMock }));
        const fromMock = vi.fn(() => ({ where: whereMock }));
        return { from: fromMock };
      });

      const result = await manager.triggerManualRotation('wallet-1', 'user-1', {
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
      });

      expect(result).toEqual(rotationResult);
      expect(mockExecuteRotation).toHaveBeenCalled();
    });

    it('should add new watcher IDs to processing queue', async () => {
      mockExecuteRotation.mockResolvedValue(createRotationResult({ added: ['SOLUSDT'] }));
      mockDbSelect.mockImplementation(() => {
        const limitMock = vi.fn().mockResolvedValue([]);
        const whereMock = vi.fn(() => ({ limit: limitMock }));
        const fromMock = vi.fn(() => ({ where: whereMock }));
        return { from: fromMock };
      });

      await manager.triggerManualRotation('wallet-1', 'user-1', {
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
      });

      expect(deps.addToProcessingQueue).toHaveBeenCalled();
    });

    it('passes the value of the orders on to a rotation started by hand', async () => {
      mockExecuteRotation.mockResolvedValue(createRotationResult());

      await manager.triggerManualRotation('wallet-1', 'user-1', {
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
        orderBudget: { walletBalance: 5000, positionSizePercent: 20 },
      });

      expect(mockExecuteRotation).toHaveBeenCalledWith(
        'wallet-1',
        'user-1',
        expect.objectContaining({
          orderBudget: { walletBalance: 5000, positionSizePercent: 20 },
        })
      );
    });

    it('should pass btcCorrelationFilter when set', async () => {
      mockExecuteRotation.mockResolvedValue(createRotationResult());

      await manager.triggerManualRotation('wallet-1', 'user-1', {
        targetWatcherCount: 5,
        dynamicSymbolExcluded: null,
        marketType: 'FUTURES',
        interval: '1h',
        useBtcCorrelationFilter: true,
      });

      expect(mockExecuteRotation).toHaveBeenCalledWith(
        'wallet-1',
        'user-1',
        expect.objectContaining({
          useBtcCorrelationFilter: true,
        })
      );
    });
  });

  describe('restoreRotationStates', () => {
    const DYNAMIC_WATCHER = { walletId: 'w1', userId: 'u1', interval: '1h', marketType: 'FUTURES', isManual: false, profileId: 'p1' };

    it('should skip manual watchers', async () => {
      await manager.restoreRotationStates([{ ...DYNAMIC_WATCHER, isManual: true }], () => 0);

      expect(mockLoadRotationSettings).not.toHaveBeenCalled();
      expect(mockExecuteRotation).not.toHaveBeenCalled();
    });

    it('should restore one rotation per wallet and interval, with its profile and its number of coins', async () => {
      mockExecuteRotation.mockResolvedValue(createRotationResult());

      await manager.restoreRotationStates([DYNAMIC_WATCHER, DYNAMIC_WATCHER], () => 0);

      expect(mockLoadRotationSettings).toHaveBeenCalledWith({
        walletId: 'w1', interval: '1h', marketType: 'FUTURES', profileId: 'p1', targetWatcherCount: 2,
      });
      expect(mockExecuteRotation).toHaveBeenCalledTimes(1);
      expect(mockExecuteRotation).toHaveBeenCalledWith('w1', 'u1', expect.objectContaining({ limit: 2 }));
      expect(manager.getRotationProfileId('w1')).toBe('p1');
    });

    it('should skip wallets without dynamic symbol selection enabled', async () => {
      mockLoadRotationSettings.mockImplementationOnce(async (target: object) => ({ ...storedSettings, ...target, useDynamicSymbolSelection: false }));

      await manager.restoreRotationStates([DYNAMIC_WATCHER], () => 0);

      expect(mockExecuteRotation).not.toHaveBeenCalled();
    });

    it('should go on with the other wallets when one fails', async () => {
      mockLoadRotationSettings.mockRejectedValueOnce(new Error('No auto-trading config found'));
      mockExecuteRotation.mockResolvedValue(createRotationResult());

      await manager.restoreRotationStates([DYNAMIC_WATCHER, { ...DYNAMIC_WATCHER, walletId: 'w2' }], () => 0);

      expect(manager.isRotationActive('w1')).toBe(false);
      expect(manager.isRotationActive('w2')).toBe(true);
    });
  });

  describe('rotation state management', () => {
    it('should initialize with empty rotation states', () => {
      expect((manager as any).rotationStates.size).toBe(0);
    });

    it('should initialize with empty pending watchers', () => {
      expect((manager as any).rotationPendingWatchers.size).toBe(0);
    });

    it('should initialize with empty recently rotated watchers', () => {
      expect((manager as any).recentlyRotatedWatchers.size).toBe(0);
    });
  });
});
