import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Kline } from '@marketmind/types';

const { mockPineCompute } = vi.hoisted(() => ({
  mockPineCompute: vi.fn(async (): Promise<(number | null)[]> => [50000, 50100, 50200, 50300, 50400]),
}));

vi.mock('../../pine/PineIndicatorService', () => {
  class MockPineIndicatorService {
    compute = mockPineCompute;
  }
  return { PineIndicatorService: MockPineIndicatorService };
});

import { FilterManager, type FilterConfig } from '../FilterManager';

const createMockKlines = (count: number): Kline[] => {
  return Array(count).fill(null).map((_, i) => ({
    openTime: Date.now() + i * 3600000,
    closeTime: Date.now() + (i + 1) * 3600000,
    open: String(50000 + i * 100),
    high: String(50500 + i * 100),
    low: String(49500 + i * 100),
    close: String(50100 + i * 100),
    volume: '1000',
    quoteVolume: '50000000',
    trades: 1000,
    takerBuyBaseVolume: '500',
    takerBuyQuoteVolume: '25000000',
  }));
};

describe('FilterManager', () => {
  let manager: FilterManager;

  beforeEach(() => {
    vi.clearAllMocks();
    manager = new FilterManager({});
  });

  describe('constructor', () => {
    it('should create with default config', () => {
      const fm = new FilterManager({});
      expect(fm).toBeDefined();
      expect(fm.stats.skippedTrend).toBe(0);
    });

    it('should create with custom config', () => {
      const config: FilterConfig = {
        onlyLong: true,
        useTrendFilter: true,
        trendFilterPeriod: 100,
        useCooldown: true,
        cooldownMinutes: 30,
      };
      const fm = new FilterManager(config);
      expect(fm).toBeDefined();
    });
  });

  describe('initialize', () => {
    it('should calculate EMA trend for klines', async () => {
      const klines = createMockKlines(250);
      await manager.initialize(klines, '2024-01-01', '2024-12-31', 'BTCUSDT');

      expect(mockPineCompute).toHaveBeenCalled();
      expect(manager.getEmaTrend()).toHaveLength(5);
    });

    it('should use custom trend period', async () => {
      const customManager = new FilterManager({ trendFilterPeriod: 100 });
      const klines = createMockKlines(150);

      await customManager.initialize(klines, '2024-01-01', '2024-12-31', 'BTCUSDT');

      expect(mockPineCompute).toHaveBeenCalledWith('ema', klines, { period: 100 });
    });
  });

  describe('checkMaxPositions', () => {
    it('should allow when below max positions', () => {
      const openPositions = [
        { exitTime: Date.now() + 3600000, positionValue: 1000 },
        { exitTime: Date.now() + 7200000, positionValue: 1000 },
      ];

      const result = manager.checkMaxPositions(openPositions, Date.now());

      expect(result).toBe(true);
    });

    it('should block when at max positions', () => {
      const customManager = new FilterManager({ maxConcurrentPositions: 2 });
      const openPositions = [
        { exitTime: Date.now() + 3600000, positionValue: 1000 },
        { exitTime: Date.now() + 7200000, positionValue: 1000 },
      ];

      const result = customManager.checkMaxPositions(openPositions, Date.now());

      expect(result).toBe(false);
      expect(customManager.stats.skippedMaxPositions).toBe(1);
    });

    it('should not count closed positions', () => {
      const customManager = new FilterManager({ maxConcurrentPositions: 2 });
      const now = Date.now();
      const openPositions = [
        { exitTime: now - 3600000, positionValue: 1000 },
        { exitTime: now + 3600000, positionValue: 1000 },
      ];

      const result = customManager.checkMaxPositions(openPositions, now);

      expect(result).toBe(true);
    });
  });

  describe('checkDailyLossLimit', () => {
    it('should allow when no daily loss limit configured', () => {
      const result = manager.checkDailyLossLimit(Date.now());
      expect(result).toBe(true);
    });

    it('should allow when daily loss limit not reached', () => {
      const customManager = new FilterManager({ dailyLossLimit: 5 });

      const result = customManager.checkDailyLossLimit(Date.now());

      expect(result).toBe(true);
    });

    it('should block when daily loss limit reached', () => {
      const customManager = new FilterManager({ dailyLossLimit: 5 });
      const now = Date.now();

      customManager.checkDailyLossLimit(now);
      customManager.updateDailyPnl(-600, 10000);

      const result = customManager.checkDailyLossLimit(now);

      expect(result).toBe(false);
      expect(customManager.stats.skippedDailyLossLimit).toBe(1);
    });

    it('should reset daily loss on new day', () => {
      const customManager = new FilterManager({ dailyLossLimit: 5 });
      const yesterday = Date.now() - 24 * 60 * 60 * 1000;
      const today = Date.now();

      customManager.checkDailyLossLimit(yesterday);
      customManager.updateDailyPnl(-600, 10000);

      const result = customManager.checkDailyLossLimit(today);

      expect(result).toBe(true);
    });
  });

  describe('checkDailyLossLimit with the risk of the new trade', () => {
    it('skips the trade whose stop would pass the limit', () => {
      const customManager = new FilterManager({ dailyLossLimit: 5 });
      const setupTime = new Date('2024-01-15T10:00:00Z').getTime();
      customManager.checkDailyLossLimit(setupTime);
      customManager.updateDailyPnl(-400, 10000);

      expect(customManager.checkDailyLossLimit(setupTime, { risk: 100, initialCapital: 10000 })).toBe(true);
      expect(customManager.checkDailyLossLimit(setupTime, { risk: 101, initialCapital: 10000 })).toBe(false);
      expect(customManager.stats.skippedDailyLossLimit).toBe(1);
    });
  });

  describe('updateDailyPnl', () => {
    it('should track cumulative PnL', () => {
      const customManager = new FilterManager({ dailyLossLimit: 10 });
      customManager.checkDailyLossLimit(Date.now());

      customManager.updateDailyPnl(-200, 10000);
      expect(customManager.checkDailyLossLimit(Date.now())).toBe(true);

      customManager.updateDailyPnl(-200, 10000);
      expect(customManager.checkDailyLossLimit(Date.now())).toBe(true);

      customManager.updateDailyPnl(-700, 10000);
      expect(customManager.checkDailyLossLimit(Date.now())).toBe(false);
    });
  });

  describe('checkCooldown', () => {
    it('should allow when cooldown disabled', () => {
      const result = manager.checkCooldown('setup1', 'BTCUSDT', '1h', Date.now());
      expect(result).toBe(true);
    });

    it('should allow first trade for setup', () => {
      const customManager = new FilterManager({ useCooldown: true, cooldownMinutes: 15 });

      const result = customManager.checkCooldown('setup1', 'BTCUSDT', '1h', Date.now());

      expect(result).toBe(true);
    });

    const HOUR = 60 * 60 * 1000;
    const CANDLE = new Date('2024-01-15T10:00:00Z').getTime();

    it('skips nothing when a candle is longer than the setting', () => {
      const customManager = new FilterManager({ useCooldown: true });
      customManager.startCooldown('setup1', 'BTCUSDT', '1h', CANDLE);

      expect(customManager.checkCooldown('setup1', 'BTCUSDT', '1h', CANDLE)).toBe(true);
    });

    it('skips the candle a trade closed in and lets the next one through', () => {
      const customManager = new FilterManager({ useCooldown: true, cooldownMinutes: 60 });
      customManager.startCooldown('setup1', 'BTCUSDT', '1h', CANDLE);

      expect(customManager.checkCooldown('setup1', 'BTCUSDT', '1h', CANDLE - HOUR)).toBe(true);
      expect(customManager.checkCooldown('setup1', 'BTCUSDT', '1h', CANDLE)).toBe(false);
      expect(customManager.checkCooldown('setup1', 'BTCUSDT', '1h', CANDLE + HOUR)).toBe(true);
      expect(customManager.stats.skippedCooldown).toBe(1);
    });

    it('counts the setting in candles of the interval', () => {
      const customManager = new FilterManager({ useCooldown: true, cooldownMinutes: 120 });
      customManager.startCooldown('setup1', 'BTCUSDT', '1h', CANDLE);

      expect(customManager.checkCooldown('setup1', 'BTCUSDT', '1h', CANDLE + HOUR)).toBe(false);
      expect(customManager.checkCooldown('setup1', 'BTCUSDT', '1h', CANDLE + 2 * HOUR)).toBe(true);
    });

    it('should track cooldown per setup/symbol/interval combination', () => {
      const customManager = new FilterManager({ useCooldown: true, cooldownMinutes: 60 });
      customManager.startCooldown('setup1', 'BTCUSDT', '1h', CANDLE);

      expect(customManager.checkCooldown('setup2', 'BTCUSDT', '1h', CANDLE)).toBe(true);
      expect(customManager.checkCooldown('setup1', 'ETHUSDT', '1h', CANDLE)).toBe(true);
      expect(customManager.checkCooldown('setup1', 'BTCUSDT', '4h', CANDLE)).toBe(true);
    });
  });

  describe('checkDirection', () => {
    it('should allow all directions when onlyLong is false', () => {
      expect(manager.checkDirection('LONG')).toBe(true);
      expect(manager.checkDirection('SHORT')).toBe(true);
    });

    it('should block SHORT when onlyLong is true', () => {
      const customManager = new FilterManager({ onlyLong: true });

      expect(customManager.checkDirection('LONG')).toBe(true);
      expect(customManager.checkDirection('SHORT')).toBe(false);
    });

    it('should block SHORT when directionMode is long_only', () => {
      const customManager = new FilterManager({ directionMode: 'long_only' });

      expect(customManager.checkDirection('LONG')).toBe(true);
      expect(customManager.checkDirection('SHORT')).toBe(false);
    });

    it('should block LONG when directionMode is short_only', () => {
      const customManager = new FilterManager({ directionMode: 'short_only' });

      expect(customManager.checkDirection('LONG')).toBe(false);
      expect(customManager.checkDirection('SHORT')).toBe(true);
    });

    it('should allow all directions when directionMode is undefined', () => {
      const customManager = new FilterManager({});

      expect(customManager.checkDirection('LONG')).toBe(true);
      expect(customManager.checkDirection('SHORT')).toBe(true);
    });

    it('should prefer directionMode over onlyLong when both set', () => {
      const customManager = new FilterManager({ onlyLong: true, directionMode: 'short_only' });

      expect(customManager.checkDirection('LONG')).toBe(false);
      expect(customManager.checkDirection('SHORT')).toBe(true);
    });
  });

  describe('checkEntryFilters', () => {
    const sessionClosed: FilterConfig = { useSessionFilter: true, sessionStartUtc: 5, sessionEndUtc: 5 };
    const candles = createMockKlines(5);
    const entry = {
      klines: candles, setupIndex: 4, direction: 'LONG' as const, setupType: 'test-setup', symbol: 'ETHUSDT',
      interval: '1h', marketType: 'FUTURES' as const, tradesCount: 0,
      sources: { getBtcKlines: async () => candles, getHigherKlines: async () => candles },
    };

    it('should count the filter that blocked', async () => {
      const blocking = new FilterManager(sessionClosed);

      expect(await blocking.checkEntryFilters(entry)).toBe(false);
      expect(blocking.stats.skippedSession).toBe(1);
      expect(blocking.getTotalSkipped()).toBe(1);
    });

    it('should say once that a filter does not apply', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      const funding = new FilterManager({ useFundingFilter: true });

      expect(await funding.checkEntryFilters(entry)).toBe(true);
      expect(await funding.checkEntryFilters(entry)).toBe(true);

      expect(log.mock.calls.filter(([line]) => String(line).includes('Funding Rate filter not applied'))).toHaveLength(1);
      log.mockRestore();
    });
  });

  describe('checkMaxExposure', () => {
    it('should allow when within max exposure', () => {
      const result = manager.checkMaxExposure(5000, 1000, 10000);
      expect(result).toBe(true);
    });

    it('should block when exceeds max exposure', () => {
      const result = manager.checkMaxExposure(8000, 3000, 10000);
      expect(result).toBe(false);
      expect(manager.stats.skippedMaxExposure).toBe(1);
    });

    it('should use custom max exposure', () => {
      const customManager = new FilterManager({ maxTotalExposure: 0.5 });

      const result = customManager.checkMaxExposure(4000, 2000, 10000);

      expect(result).toBe(false);
      expect(customManager.stats.skippedMaxExposure).toBe(1);
    });
  });

  describe('increment methods', () => {
    it('should increment klineNotFound', () => {
      manager.incrementKlineNotFound();
      expect(manager.stats.skippedKlineNotFound).toBe(1);
    });

    it('should increment minNotional', () => {
      manager.incrementMinNotional();
      expect(manager.stats.skippedMinNotional).toBe(1);
    });

    it('should increment minProfit', () => {
      manager.incrementMinProfit();
      expect(manager.stats.skippedMinProfit).toBe(1);
    });

    it('should increment riskReward', () => {
      manager.incrementRiskReward();
      expect(manager.stats.skippedRiskReward).toBe(1);
    });

    it('should increment limitExpired', () => {
      manager.incrementLimitExpired();
      expect(manager.stats.skippedLimitExpired).toBe(1);
    });
  });

  describe('getSkipStats', () => {
    it('should return copy of stats', () => {
      manager.incrementKlineNotFound();
      manager.incrementMinNotional();

      const stats = manager.getSkipStats();

      expect(stats.skippedKlineNotFound).toBe(1);
      expect(stats.skippedMinNotional).toBe(1);

      manager.incrementKlineNotFound();
      expect(stats.skippedKlineNotFound).toBe(1);
    });
  });

  describe('getTotalSkipped', () => {
    it('should return sum of all skipped counts', () => {
      manager.incrementKlineNotFound();
      manager.incrementKlineNotFound();
      manager.incrementMinNotional();
      manager.incrementRiskReward();

      const total = manager.getTotalSkipped();

      expect(total).toBe(4);
    });

    it('should return 0 when no skips', () => {
      expect(manager.getTotalSkipped()).toBe(0);
    });
  });

  describe('checkPositionConflict', () => {
    it('should allow when no existing position for symbol', () => {
      const result = manager.checkPositionConflict('BTCUSDT', 'LONG', 0);
      expect(result).toBe(true);
    });

    it('should allow when same direction as existing position', () => {
      manager.updatePositionTracking('BTCUSDT', 'LONG', true);

      const result = manager.checkPositionConflict('BTCUSDT', 'LONG', 0);

      expect(result).toBe(true);
    });

    it('should block when opposite direction to existing position', () => {
      manager.updatePositionTracking('BTCUSDT', 'LONG', true);

      const result = manager.checkPositionConflict('BTCUSDT', 'SHORT', 0);

      expect(result).toBe(false);
      expect(manager.stats.skippedPositionConflict).toBe(1);
    });

    it('should allow after position is closed', () => {
      manager.updatePositionTracking('BTCUSDT', 'LONG', true);
      manager.updatePositionTracking('BTCUSDT', 'LONG', false);

      const result = manager.checkPositionConflict('BTCUSDT', 'SHORT', 0);

      expect(result).toBe(true);
    });

    it('should track positions per symbol independently', () => {
      manager.updatePositionTracking('BTCUSDT', 'LONG', true);
      manager.updatePositionTracking('ETHUSDT', 'SHORT', true);

      expect(manager.checkPositionConflict('BTCUSDT', 'LONG', 0)).toBe(true);
      expect(manager.checkPositionConflict('BTCUSDT', 'SHORT', 0)).toBe(false);
      expect(manager.checkPositionConflict('ETHUSDT', 'SHORT', 0)).toBe(true);
      expect(manager.checkPositionConflict('ETHUSDT', 'LONG', 0)).toBe(false);
    });
  });

  describe('checkStrategyPositionLimit', () => {
    it('should allow when maxPerStrategy is undefined', () => {
      const result = manager.checkStrategyPositionLimit('SETUP_9_1', undefined, 0);
      expect(result).toBe(true);
    });

    it('should allow when maxPerStrategy is 0', () => {
      const result = manager.checkStrategyPositionLimit('SETUP_9_1', 0, 0);
      expect(result).toBe(true);
    });

    it('should allow when below max per strategy', () => {
      manager.updateStrategyPositionCount('SETUP_9_1', 1);

      const result = manager.checkStrategyPositionLimit('SETUP_9_1', 3, 0);

      expect(result).toBe(true);
    });

    it('should block when at max per strategy', () => {
      manager.updateStrategyPositionCount('SETUP_9_1', 1);
      manager.updateStrategyPositionCount('SETUP_9_1', 1);
      manager.updateStrategyPositionCount('SETUP_9_1', 1);

      const result = manager.checkStrategyPositionLimit('SETUP_9_1', 3, 0);

      expect(result).toBe(false);
      expect(manager.stats.skippedMaxPositions).toBe(1);
    });

    it('should track counts per strategy independently', () => {
      manager.updateStrategyPositionCount('SETUP_9_1', 1);
      manager.updateStrategyPositionCount('SETUP_9_1', 1);
      manager.updateStrategyPositionCount('SETUP_9_2', 1);

      expect(manager.checkStrategyPositionLimit('SETUP_9_1', 2, 0)).toBe(false);
      expect(manager.checkStrategyPositionLimit('SETUP_9_2', 2, 0)).toBe(true);
    });
  });

  describe('updateStrategyPositionCount', () => {
    it('should not go below zero', () => {
      manager.updateStrategyPositionCount('SETUP_9_1', -5);

      expect(manager.checkStrategyPositionLimit('SETUP_9_1', 1, 0)).toBe(true);
    });

    it('should handle increment and decrement', () => {
      manager.updateStrategyPositionCount('SETUP_9_1', 1);
      manager.updateStrategyPositionCount('SETUP_9_1', 1);
      manager.updateStrategyPositionCount('SETUP_9_1', -1);

      expect(manager.checkStrategyPositionLimit('SETUP_9_1', 1, 0)).toBe(false);
      expect(manager.checkStrategyPositionLimit('SETUP_9_1', 2, 0)).toBe(true);
    });
  });

  describe('incrementPyramidSkipped', () => {
    it('should increment pyramid skipped count', () => {
      manager.incrementPyramidSkipped();
      expect(manager.stats.skippedPyramid).toBe(1);

      manager.incrementPyramidSkipped();
      expect(manager.stats.skippedPyramid).toBe(2);
    });
  });

  describe('incrementPyramidEntries', () => {
    it('should increment pyramid entries count', () => {
      manager.incrementPyramidEntries();
      expect(manager.stats.pyramidEntries).toBe(1);

      manager.incrementPyramidEntries();
      expect(manager.stats.pyramidEntries).toBe(2);
    });
  });

  describe('updateDailyPnl - no dailyLossLimit configured', () => {
    it('should do nothing when dailyLossLimit is not set', () => {
      manager.updateDailyPnl(-5000, 10000);
      expect(manager.checkDailyLossLimit(Date.now())).toBe(true);
    });
  });

  describe('checkMaxPositions - empty positions array', () => {
    it('should allow when no open positions exist', () => {
      const customManager = new FilterManager({ maxConcurrentPositions: 1 });
      const result = customManager.checkMaxPositions([], Date.now());
      expect(result).toBe(true);
    });
  });

  describe('initialize - handles null EMA values', () => {
    it('should map null EMA values to 0', async () => {
      mockPineCompute.mockResolvedValueOnce([null, 50100, null, 50300, null] as (number | null)[]);
      const klines = createMockKlines(50);

      await manager.initialize(klines, '2024-01-01', '2024-12-31', 'BTCUSDT');

      const emaTrend = manager.getEmaTrend();
      expect(emaTrend[0]).toBe(0);
      expect(emaTrend[1]).toBe(50100);
      expect(emaTrend[2]).toBe(0);
    });
  });
});
