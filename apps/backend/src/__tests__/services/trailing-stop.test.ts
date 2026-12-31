import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  calculateATRTrailingStop,
  calculateProfitPercent,
  calculateProgressiveFloor,
  computeTrailingStop,
  DEFAULT_TRAILING_STOP_CONFIG,
  findBestSwingStop,
  shouldUpdateStopLoss,
  TrailingStopService,
  type TrailingStopInput,
} from '../../services/trailing-stop/trailing-stop';
import type { TrailingStopOptimizationConfig } from '@marketmind/types';

vi.mock('../../logging/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    trace: vi.fn(),
  },
}));

vi.mock('../../services/websocket', () => ({
  getWebSocketService: vi.fn(() => null),
}));

vi.mock('../../db', () => ({
  db: {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => Promise.resolve([])),
      })),
    })),
    query: {
      priceCache: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      klines: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      setupDetections: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
      autoTradingConfig: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    },
    insert: vi.fn(() => ({
      values: vi.fn(() => ({
        onConflictDoUpdate: vi.fn(() => Promise.resolve()),
      })),
    })),
    update: vi.fn(() => ({
      set: vi.fn(() => ({
        where: vi.fn(() => Promise.resolve()),
      })),
    })),
  },
}));

describe('TrailingStop Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('calculateProfitPercent', () => {
    it('should calculate profit for long position with gain', () => {
      const profit = calculateProfitPercent(100, 110, true);
      expect(profit).toBe(0.1);
    });

    it('should calculate loss for long position with loss', () => {
      const profit = calculateProfitPercent(100, 90, true);
      expect(profit).toBe(-0.1);
    });

    it('should calculate profit for short position with gain', () => {
      const profit = calculateProfitPercent(100, 90, false);
      expect(profit).toBe(0.1);
    });

    it('should calculate loss for short position with loss', () => {
      const profit = calculateProfitPercent(100, 110, false);
      expect(profit).toBe(-0.1);
    });

    it('should return 0 for no price change', () => {
      const profitLong = calculateProfitPercent(100, 100, true);
      const profitShort = calculateProfitPercent(100, 100, false);

      expect(profitLong).toBe(0);
      expect(profitShort).toBe(0);
    });
  });

  describe('calculateProgressiveFloor', () => {
    it('should calculate floor for profitable long position', () => {
      const floor = calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: 110,
        lowestPrice: undefined,
        isLong: true,
        trailingDistancePercent: 0.5,
      });
      expect(floor).toBe(105);
    });

    it('should calculate floor for profitable short position', () => {
      const floor = calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: undefined,
        lowestPrice: 90,
        isLong: false,
        trailingDistancePercent: 0.5,
      });
      expect(floor).toBe(95);
    });

    it('should return null when long has no profit', () => {
      const floor = calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: 100,
        lowestPrice: undefined,
        isLong: true,
        trailingDistancePercent: 0.5,
      });
      expect(floor).toBeNull();
    });

    it('should return null when short has no profit', () => {
      const floor = calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: undefined,
        lowestPrice: 100,
        isLong: false,
        trailingDistancePercent: 0.5,
      });
      expect(floor).toBeNull();
    });

    it('should return null when highestPrice is undefined for long', () => {
      const floor = calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: undefined,
        lowestPrice: undefined,
        isLong: true,
        trailingDistancePercent: 0.5,
      });
      expect(floor).toBeNull();
    });

    it('should return null when lowestPrice is undefined for short', () => {
      const floor = calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: undefined,
        lowestPrice: undefined,
        isLong: false,
        trailingDistancePercent: 0.5,
      });
      expect(floor).toBeNull();
    });

    it('should return null when long highestPrice is below entry', () => {
      const floor = calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: 95,
        lowestPrice: undefined,
        isLong: true,
        trailingDistancePercent: 0.5,
      });
      expect(floor).toBeNull();
    });

    it('should return null when short lowestPrice is above entry', () => {
      const floor = calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: undefined,
        lowestPrice: 105,
        isLong: false,
        trailingDistancePercent: 0.5,
      });
      expect(floor).toBeNull();
    });
  });

  describe('findBestSwingStop', () => {
    const swingPoints = [
      { price: 95, type: 'low' as const },
      { price: 105, type: 'high' as const },
      { price: 98, type: 'low' as const },
      { price: 108, type: 'high' as const },
      { price: 101, type: 'low' as const },
      { price: 112, type: 'high' as const },
    ];

    it('should find best swing low for long position', () => {
      const stop = findBestSwingStop({ swingPoints, currentPrice: 110, entryPrice: 100, isLong: true, minDistancePercent: 0.002 });
      expect(stop).not.toBeNull();
      expect(stop).toBeLessThan(110);
      expect(stop).toBeGreaterThan(100);
    });

    it('should find best swing high for short position', () => {
      const shortSwingPoints = [
        { price: 95, type: 'low' as const },
        { price: 102, type: 'high' as const },
        { price: 98, type: 'low' as const },
        { price: 100, type: 'high' as const },
      ];
      const stop = findBestSwingStop({ swingPoints: shortSwingPoints, currentPrice: 95, entryPrice: 105, isLong: false, minDistancePercent: 0.002 });
      expect(stop).not.toBeNull();
      expect(stop).toBeGreaterThan(95);
      expect(stop).toBeLessThan(105);
    });

    it('should return null when no valid swing points for long', () => {
      const stop = findBestSwingStop({ swingPoints, currentPrice: 100, entryPrice: 100, isLong: true, minDistancePercent: 0.002 });
      expect(stop).toBeNull();
    });

    it('should return null when no valid swing points for short', () => {
      const stop = findBestSwingStop({ swingPoints, currentPrice: 115, entryPrice: 105, isLong: false, minDistancePercent: 0.002 });
      expect(stop).toBeNull();
    });

    it('should return null for empty swing points', () => {
      const stop = findBestSwingStop({ swingPoints: [], currentPrice: 110, entryPrice: 100, isLong: true, minDistancePercent: 0.002 });
      expect(stop).toBeNull();
    });
  });

  describe('shouldUpdateStopLoss', () => {
    it('should return true when no current stop loss', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 100, currentStopLoss: null, isLong: true })).toBe(true);
      expect(shouldUpdateStopLoss({ newStopLoss: 100, currentStopLoss: null, isLong: false })).toBe(true);
    });

    it('should return true when new stop is better for long', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 102, currentStopLoss: 100, isLong: true })).toBe(true);
    });

    it('should return false when new stop is worse for long', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 98, currentStopLoss: 100, isLong: true })).toBe(false);
    });

    it('should return true when new stop is better for short', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 98, currentStopLoss: 100, isLong: false })).toBe(true);
    });

    it('should return false when new stop is worse for short', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 102, currentStopLoss: 100, isLong: false })).toBe(false);
    });

    it('should return false when stops are equal', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 100, currentStopLoss: 100, isLong: true })).toBe(false);
      expect(shouldUpdateStopLoss({ newStopLoss: 100, currentStopLoss: 100, isLong: false })).toBe(false);
    });
  });

  describe('calculateATRTrailingStop', () => {
    it('should calculate ATR stop for long position', () => {
      const stop = calculateATRTrailingStop({ extremePrice: 110, atr: 5, isLong: true, atrMultiplier: 2 });
      expect(stop).toBe(100);
    });

    it('should calculate ATR stop for short position', () => {
      const stop = calculateATRTrailingStop({ extremePrice: 90, atr: 5, isLong: false, atrMultiplier: 2 });
      expect(stop).toBe(100);
    });

    it('should scale with ATR multiplier', () => {
      const stopMultiplier2 = calculateATRTrailingStop({ extremePrice: 110, atr: 5, isLong: true, atrMultiplier: 2 });
      const stopMultiplier3 = calculateATRTrailingStop({ extremePrice: 110, atr: 5, isLong: true, atrMultiplier: 3 });

      expect(stopMultiplier3).toBeLessThan(stopMultiplier2);
    });
  });

  describe('computeTrailingStop', () => {
    const defaultConfig: TrailingStopOptimizationConfig = {
      ...DEFAULT_TRAILING_STOP_CONFIG,
      forceActivated: true,
    };

    it('should return null when profit is below threshold', () => {
      const input: TrailingStopInput = {
        entryPrice: 100,
        currentPrice: 100.2,
        currentStopLoss: null,
        side: 'LONG',
        swingPoints: [],
      };

      const result = computeTrailingStop(input, defaultConfig);
      expect(result).toBeNull();
    });

    it('should return progressive_trail for 1% profit', () => {
      const input: TrailingStopInput = {
        entryPrice: 100,
        currentPrice: 101,
        currentStopLoss: null,
        side: 'LONG',
        swingPoints: [],
        highestPrice: 101,
      };

      const result = computeTrailingStop(input, defaultConfig);
      expect(result).not.toBeNull();
      expect(result!.reason).toBe('progressive_trail');
      expect(result!.newStopLoss).toBeGreaterThan(100);
      expect(result!.newStopLoss).toBeLessThan(101);
    });

    it('should return progressive_trail for higher profit', () => {
      const input: TrailingStopInput = {
        entryPrice: 100,
        currentPrice: 102,
        currentStopLoss: null,
        side: 'LONG',
        swingPoints: [],
        highestPrice: 102,
      };

      const result = computeTrailingStop(input, defaultConfig);
      expect(result).not.toBeNull();
      expect(result!.reason).toBe('progressive_trail');
    });

    it('should return null when stop loss would not improve', () => {
      const input: TrailingStopInput = {
        entryPrice: 100,
        currentPrice: 100.6,
        currentStopLoss: 100,
        side: 'LONG',
        swingPoints: [],
      };

      const result = computeTrailingStop(input, defaultConfig);
      expect(result).toBeNull();
    });

    it('should use swing stop when available for long', () => {
      const input: TrailingStopInput = {
        entryPrice: 100,
        currentPrice: 105,
        currentStopLoss: null,
        side: 'LONG',
        swingPoints: [{ price: 103, type: 'low' }],
        highestPrice: 105,
      };

      const result = computeTrailingStop(input, defaultConfig);
      expect(result).not.toBeNull();
    });

    it('should use ATR stop when configured', () => {
      const input: TrailingStopInput = {
        entryPrice: 100,
        currentPrice: 105,
        currentStopLoss: null,
        side: 'LONG',
        swingPoints: [],
        atr: 1,
        highestPrice: 105,
      };

      const config: TrailingStopOptimizationConfig = {
        ...defaultConfig,
        useATRMultiplier: true,
        atrMultiplier: 2,
      };

      const result = computeTrailingStop(input, config);
      expect(result).not.toBeNull();
    });

    it('should handle short positions correctly', () => {
      const input: TrailingStopInput = {
        entryPrice: 100,
        currentPrice: 99,
        currentStopLoss: null,
        side: 'SHORT',
        swingPoints: [],
        lowestPrice: 99,
      };

      const result = computeTrailingStop(input, defaultConfig);
      expect(result).not.toBeNull();
      expect(result!.reason).toBe('progressive_trail');
      expect(result!.newStopLoss).toBeLessThan(100);
      expect(result!.newStopLoss).toBeGreaterThan(99);
    });

    it('should use progressive trail when highest price set', () => {
      const input: TrailingStopInput = {
        entryPrice: 100,
        currentPrice: 108,
        currentStopLoss: null,
        side: 'LONG',
        swingPoints: [],
        highestPrice: 110,
      };

      const config: TrailingStopOptimizationConfig = {
        ...defaultConfig,
        trailingDistancePercent: 0.5,
      };

      const result = computeTrailingStop(input, config);
      expect(result).not.toBeNull();
    });
  });

  describe('TrailingStopService', () => {
    describe('constructor', () => {
      it('should create service with default config', () => {
        const service = new TrailingStopService();
        const config = service.getConfig();

        expect(config.minTrailingDistancePercent).toBeDefined();
        expect(config.useATRMultiplier).toBeDefined();
      });

      it('should create service with custom config', () => {
        const service = new TrailingStopService({
          atrMultiplier: 3,
          marketType: 'FUTURES',
        });

        const config = service.getConfig();
        expect(config.atrMultiplier).toBe(3);
        expect(config.marketType).toBe('FUTURES');
      });
    });

    describe('updateConfig', () => {
      it('should update config values', () => {
        const service = new TrailingStopService();
        service.updateConfig({ atrMultiplier: 4 });

        const config = service.getConfig();
        expect(config.atrMultiplier).toBe(4);
      });

      it('should preserve existing config values', () => {
        const service = new TrailingStopService({ marketType: 'FUTURES' });
        service.updateConfig({ atrMultiplier: 4 });

        const config = service.getConfig();
        expect(config.atrMultiplier).toBe(4);
        expect(config.marketType).toBe('FUTURES');
      });
    });

    describe('getConfig', () => {
      it('should return a copy of config', () => {
        const service = new TrailingStopService();
        const config1 = service.getConfig();
        const config2 = service.getConfig();

        expect(config1).toEqual(config2);
        expect(config1).not.toBe(config2);
      });
    });

    describe('updateTrailingStops', () => {
      it('should return empty array when no open executions', async () => {
        const service = new TrailingStopService();
        const updates = await service.updateTrailingStops();

        expect(updates).toEqual([]);
      });
    });
  });

  describe('DEFAULT_TRAILING_STOP_CONFIG', () => {
    it('should have valid min trailing distance', () => {
      expect(DEFAULT_TRAILING_STOP_CONFIG.minTrailingDistancePercent).toBeGreaterThan(0);
      expect(DEFAULT_TRAILING_STOP_CONFIG.minTrailingDistancePercent).toBeLessThan(0.1);
    });

    it('should have valid swing lookback', () => {
      expect(DEFAULT_TRAILING_STOP_CONFIG.swingLookback).toBeGreaterThan(0);
    });

    it('should have valid ATR multiplier', () => {
      expect(DEFAULT_TRAILING_STOP_CONFIG.atrMultiplier).toBeGreaterThan(0);
    });

    it('should have valid trailing distance percent', () => {
      expect(DEFAULT_TRAILING_STOP_CONFIG.trailingDistancePercent).toBeGreaterThan(0);
    });

    it('should default to FUTURES market', () => {
      expect(DEFAULT_TRAILING_STOP_CONFIG.marketType).toBe('FUTURES');
    });

    it('should default to no BNB discount', () => {
      expect(DEFAULT_TRAILING_STOP_CONFIG.useBnbDiscount).toBe(false);
    });
  });
});
