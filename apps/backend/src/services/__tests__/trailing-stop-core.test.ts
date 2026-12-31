import { assert, describe, it, expect } from 'vitest';
import type { FibonacciProjectionData } from '@marketmind/types';
import { TRAILING_STOP } from '../../constants';

import {
  calculateProfitPercent,
  calculateProgressiveFloor,
  calculateATRTrailingStop,
  findBestSwingStop,
  reachesTrailingActivation,
  shouldUpdateStopLoss,
  computeTrailingStopCore,
  type TrailingStopCoreInput,
  type TrailingStopCoreConfig,
} from '../trailing-stop/trailing-stop-core';

const makeFibProjection = (
  swingLow: number,
  swingHigh: number,
  levels: Array<{ level: number; price: number; label: string }> = []
): FibonacciProjectionData => ({
  swingLow: { price: swingLow, index: 0, timestamp: 1000 },
  swingHigh: { price: swingHigh, index: 10, timestamp: 2000 },
  levels,
  range: Math.abs(swingHigh - swingLow),
  primaryLevel: 1.618,
});

describe('trailing-stop-core', () => {
  describe('calculateProfitPercent', () => {
    it('should return positive profit for LONG when price rises', () => {
      expect(calculateProfitPercent(100, 110, true)).toBe(0.1);
    });

    it('should return negative profit for LONG when price drops', () => {
      expect(calculateProfitPercent(100, 90, true)).toBe(-0.1);
    });

    it('should return positive profit for SHORT when price drops', () => {
      expect(calculateProfitPercent(100, 90, false)).toBe(0.1);
    });

    it('should return negative profit for SHORT when price rises', () => {
      expect(calculateProfitPercent(100, 110, false)).toBe(-0.1);
    });

    it('should return 0 when current price equals entry price', () => {
      expect(calculateProfitPercent(100, 100, true)).toBe(0);
      expect(calculateProfitPercent(100, 100, false)).toBe(0);
    });

    it('should handle small price changes', () => {
      expect(calculateProfitPercent(50000, 50025, true)).toBeCloseTo(0.0005, 6);
    });
  });

  describe('calculateProgressiveFloor', () => {
    it('should return progressive stop for LONG with profit', () => {
      const result = calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: 120,
        lowestPrice: undefined,
        isLong: true,
        trailingDistancePercent: 0.3,
      });
      expect(result).not.toBeNull();
      const peakProfit = (120 - 100) / 100;
      const floorProfit = peakProfit * (1 - 0.3);
      expect(result).toBeCloseTo(100 * (1 + floorProfit), 6);
    });

    it('should return progressive stop for SHORT with profit', () => {
      const result = calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: undefined,
        lowestPrice: 80,
        isLong: false,
        trailingDistancePercent: 0.3,
      });
      expect(result).not.toBeNull();
      const peakProfit = (100 - 80) / 100;
      const floorProfit = peakProfit * (1 - 0.3);
      expect(result).toBeCloseTo(100 * (1 - floorProfit), 6);
    });

    it('should return null for LONG when highestPrice is undefined', () => {
      expect(calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: undefined,
        lowestPrice: undefined,
        isLong: true,
        trailingDistancePercent: 0.3,
      })).toBeNull();
    });

    it('should return null for SHORT when lowestPrice is undefined', () => {
      expect(calculateProgressiveFloor({
        entryPrice: 100,
        highestPrice: undefined,
        lowestPrice: undefined,
        isLong: false,
        trailingDistancePercent: 0.3,
      })).toBeNull();
    });

    it('should return null for LONG when highestPrice <= entryPrice', () => {
      expect(calculateProgressiveFloor({ entryPrice: 100, highestPrice: 100, lowestPrice: undefined, isLong: true, trailingDistancePercent: 0.3 })).toBeNull();
      expect(calculateProgressiveFloor({ entryPrice: 100, highestPrice: 99, lowestPrice: undefined, isLong: true, trailingDistancePercent: 0.3 })).toBeNull();
    });

    it('should return null for SHORT when lowestPrice >= entryPrice', () => {
      expect(calculateProgressiveFloor({ entryPrice: 100, highestPrice: undefined, lowestPrice: 100, isLong: false, trailingDistancePercent: 0.3 })).toBeNull();
      expect(calculateProgressiveFloor({ entryPrice: 100, highestPrice: undefined, lowestPrice: 101, isLong: false, trailingDistancePercent: 0.3 })).toBeNull();
    });

    it('should use default trailing distance when not provided', () => {
      const result = calculateProgressiveFloor({ entryPrice: 100, highestPrice: 110, lowestPrice: undefined, isLong: true });
      expect(result).not.toBeNull();
      expect(result).toBeCloseTo(100 + 10 * (1 - TRAILING_STOP.PEAK_PROFIT_FLOOR), 6);
    });
  });

  describe('calculateATRTrailingStop', () => {
    it('should subtract ATR distance for LONG', () => {
      expect(calculateATRTrailingStop({ extremePrice: 110, atr: 5, isLong: true, atrMultiplier: 2 })).toBeCloseTo(100, 6);
    });

    it('should add ATR distance for SHORT', () => {
      expect(calculateATRTrailingStop({ extremePrice: 90, atr: 5, isLong: false, atrMultiplier: 2 })).toBeCloseTo(100, 6);
    });

    it('should handle atrMultiplier of 1', () => {
      expect(calculateATRTrailingStop({ extremePrice: 100, atr: 3, isLong: true, atrMultiplier: 1 })).toBeCloseTo(97, 6);
      expect(calculateATRTrailingStop({ extremePrice: 100, atr: 3, isLong: false, atrMultiplier: 1 })).toBeCloseTo(103, 6);
    });

    it('should handle zero ATR', () => {
      expect(calculateATRTrailingStop({ extremePrice: 100, atr: 0, isLong: true, atrMultiplier: 2 })).toBe(100);
      expect(calculateATRTrailingStop({ extremePrice: 100, atr: 0, isLong: false, atrMultiplier: 2 })).toBe(100);
    });
  });

  describe('findBestSwingStop', () => {
    it('should find best swing low for LONG above entry and below current price', () => {
      const swingPoints = [
        { price: 95, type: 'low' as const },
        { price: 105, type: 'low' as const },
        { price: 108, type: 'low' as const },
      ];
      const result = findBestSwingStop({ swingPoints, currentPrice: 115, entryPrice: 100, isLong: true, minDistancePercent: 0.002 });
      expect(result).not.toBeNull();
      const expectedBuffer = 108 * 0.002;
      expect(result).toBeCloseTo(108 - expectedBuffer, 6);
    });

    it('should find best swing high for SHORT below entry and above current price', () => {
      const swingPoints = [
        { price: 105, type: 'high' as const },
        { price: 95, type: 'high' as const },
        { price: 92, type: 'high' as const },
      ];
      const result = findBestSwingStop({ swingPoints, currentPrice: 85, entryPrice: 100, isLong: false, minDistancePercent: 0.002 });
      expect(result).not.toBeNull();
      const expectedBuffer = 92 * 0.002;
      expect(result).toBeCloseTo(92 + expectedBuffer, 6);
    });

    it('should return null when no valid swing lows for LONG', () => {
      const swingPoints = [
        { price: 90, type: 'low' as const },
        { price: 95, type: 'low' as const },
      ];
      expect(findBestSwingStop({ swingPoints, currentPrice: 115, entryPrice: 100, isLong: true, minDistancePercent: 0.002 })).toBeNull();
    });

    it('should return null when no valid swing highs for SHORT', () => {
      const swingPoints = [
        { price: 110, type: 'high' as const },
        { price: 115, type: 'high' as const },
      ];
      expect(findBestSwingStop({ swingPoints, currentPrice: 85, entryPrice: 100, isLong: false, minDistancePercent: 0.002 })).toBeNull();
    });

    it('should return null for empty swing points', () => {
      expect(findBestSwingStop({ swingPoints: [], currentPrice: 115, entryPrice: 100, isLong: true, minDistancePercent: 0.002 })).toBeNull();
      expect(findBestSwingStop({ swingPoints: [], currentPrice: 85, entryPrice: 100, isLong: false, minDistancePercent: 0.002 })).toBeNull();
    });

    it('should filter by swing type (ignore highs for LONG)', () => {
      const swingPoints = [
        { price: 105, type: 'high' as const },
        { price: 108, type: 'high' as const },
      ];
      expect(findBestSwingStop({ swingPoints, currentPrice: 115, entryPrice: 100, isLong: true, minDistancePercent: 0.002 })).toBeNull();
    });

    it('should only use last 5 swing points', () => {
      const swingPoints = [
        { price: 101, type: 'low' as const },
        { price: 102, type: 'low' as const },
        { price: 103, type: 'low' as const },
        { price: 104, type: 'low' as const },
        { price: 105, type: 'low' as const },
        { price: 106, type: 'low' as const },
        { price: 107, type: 'low' as const },
      ];
      const result = findBestSwingStop({ swingPoints, currentPrice: 115, entryPrice: 100, isLong: true, minDistancePercent: 0.002 });
      expect(result).not.toBeNull();
      const expectedBuffer = 107 * 0.002;
      expect(result).toBeCloseTo(107 - expectedBuffer, 6);
    });
  });

  describe('reachesTrailingActivation', () => {
    const LONG = { side: 'LONG', entryPrice: 100, takeProfit: 120 } as const;
    const SHORT = { side: 'SHORT', entryPrice: 100, takeProfit: 80 } as const;
    const LEVELS = [{ level: 0.786, price: 115.72, label: '78.6%' }, { level: 1, price: 120, label: '100%' }];

    it.each([
      ['a LONG at the share of the way to the target', LONG, 0.75, 115, 114.9],
      ['a SHORT at the share of the way to the target', SHORT, 0.75, 85, 85.1],
      ['a LONG at the default share', LONG, undefined, 118.1, 117.9],
      ['a SHORT at the default share', SHORT, undefined, 81.9, 82.1],
      ['a LONG at the Fibonacci price', { ...LONG, takeProfit: 200, fibonacciProjection: makeFibProjection(100, 120, LEVELS) }, 0.75, 115.1, 114.9],
    ])('activates %s', (_case, trade, level, reached, short) => {
      expect(reachesTrailingActivation({ ...trade, currentPrice: reached }, level)).toBe(true);
      expect(reachesTrailingActivation({ ...trade, currentPrice: short }, level)).toBe(false);
    });

    it('never activates without a target or a projection', () => {
      expect(reachesTrailingActivation({ ...LONG, takeProfit: null, currentPrice: 119 }, 0.5)).toBe(false);
    });
  });

  describe('shouldUpdateStopLoss', () => {
    it('should return true when currentStopLoss is null', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 105, currentStopLoss: null, isLong: true })).toBe(true);
      expect(shouldUpdateStopLoss({ newStopLoss: 95, currentStopLoss: null, isLong: false })).toBe(true);
    });

    it('should return true for LONG when new stop is higher', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 106, currentStopLoss: 105, isLong: true })).toBe(true);
    });

    it('should return false for LONG when new stop is lower', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 104, currentStopLoss: 105, isLong: true })).toBe(false);
    });

    it('should return true for SHORT when new stop is lower', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 94, currentStopLoss: 95, isLong: false })).toBe(true);
    });

    it('should return false for SHORT when new stop is higher', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 96, currentStopLoss: 95, isLong: false })).toBe(false);
    });

    it('should return false when change is below 0.1% threshold', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 100.05, currentStopLoss: 100, isLong: true })).toBe(false);
      expect(shouldUpdateStopLoss({ newStopLoss: 99.95, currentStopLoss: 100, isLong: false })).toBe(false);
    });

    it('should return true when change clearly exceeds 0.1% threshold', () => {
      expect(shouldUpdateStopLoss({ newStopLoss: 100.2, currentStopLoss: 100, isLong: true })).toBe(true);
      expect(shouldUpdateStopLoss({ newStopLoss: 99.8, currentStopLoss: 100, isLong: false })).toBe(true);
    });
  });

  describe('computeTrailingStopCore', () => {
    const baseInput: TrailingStopCoreInput = {
      entryPrice: 100,
      currentPrice: 110,
      currentStopLoss: null,
      side: 'LONG',
      takeProfit: 120,
    };

    const baseConfig: TrailingStopCoreConfig = {};

    describe('without fibonacci thresholds (TP-based mode)', () => {
      it('should return null when TP progress is below activation threshold', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 101,
          takeProfit: 120,
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).toBeNull();
      });

      it('should return progressive_trail when price has passed activation threshold', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 118,
          takeProfit: 120,
          highestPrice: 119,
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).not.toBeNull();
        expect(result!.reason).toBe('progressive_trail');
      });

      it('should return null when shouldUpdateStopLoss rejects the candidate', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 118,
          takeProfit: 120,
          highestPrice: 119,
          currentStopLoss: 120,
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).toBeNull();
      });

      it('should use advanced logic when profit exceeds activation threshold', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 118,
          takeProfit: 120,
          highestPrice: 119,
          swingPoints: [
            { price: 112, type: 'low' },
          ],
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).not.toBeNull();
        expect(['swing_trail', 'atr_trail', 'progressive_trail']).toContain(result!.reason);
      });

      it('should include swing_trail candidate', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 118,
          takeProfit: 120,
          swingPoints: [
            { price: 112, type: 'low' },
          ],
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).not.toBeNull();
        expect(result!.reason).toBe('swing_trail');
      });

      it('should include atr_trail candidate', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 118,
          takeProfit: 120,
          highestPrice: 119,
          atr: 1.5,
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).not.toBeNull();
        expect(result!.reason).toBe('atr_trail');
        expect(result!.newStopLoss).toBeCloseTo(119 - 1.5 * 2, 4);
      });

      it('should return null when no takeProfit and no fibonacci', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 100.5,
          takeProfit: null,
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).toBeNull();
      });

      it('should return null when takeProfit is absent even with profit', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 102,
          takeProfit: null,
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).toBeNull();
      });

      it('should select highest candidate for LONG positions', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 118,
          takeProfit: 120,
          highestPrice: 119,
          atr: 0.5,
          swingPoints: [
            { price: 112, type: 'low' },
          ],
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).not.toBeNull();
        expect(result!.newStopLoss).toBeGreaterThan(100);
      });
    });

    describe('SHORT positions without fibonacci thresholds', () => {
      const shortInput: TrailingStopCoreInput = {
        entryPrice: 100,
        currentPrice: 88,
        currentStopLoss: null,
        side: 'SHORT',
        takeProfit: 80,
      };

      it('should return null when SHORT TP progress is below activation threshold', () => {
        const input: TrailingStopCoreInput = {
          ...shortInput,
          currentPrice: 99,
          takeProfit: 80,
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).toBeNull();
      });

      it('should return progressive_trail for SHORT at activation level', () => {
        const input: TrailingStopCoreInput = {
          ...shortInput,
          currentPrice: 82,
          takeProfit: 80,
          lowestPrice: 81,
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).not.toBeNull();
        expect(result!.reason).toBe('progressive_trail');
      });

      it('should select lowest candidate for SHORT positions', () => {
        const input: TrailingStopCoreInput = {
          ...shortInput,
          currentPrice: 82,
          takeProfit: 80,
          lowestPrice: 81,
          atr: 1,
          swingPoints: [
            { price: 92, type: 'high' },
          ],
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).not.toBeNull();
        expect(result!.newStopLoss).toBeLessThan(100);
      });
    });

    describe('with fibonacci thresholds', () => {
      const fibLevels = [
        { level: 0.786, price: 115.72, label: '78.6%' },
        { level: 0.886, price: 117.72, label: '88.6%' },
        { level: 1.0, price: 120, label: '100%' },
        { level: 1.272, price: 125.44, label: '127.2%' },
        { level: 1.618, price: 132.36, label: '161.8%' },
      ];

      const fibProjection = makeFibProjection(100, 120, fibLevels);

      const fibConfig: TrailingStopCoreConfig = {
        useFibonacciThresholds: true,
      };

      it('should return null when fibonacci activation threshold is not reached for LONG', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 115,
          fibonacciProjection: fibProjection,
        };
        const result = computeTrailingStopCore(input, fibConfig);
        expect(result).toBeNull();
      });

      it('should activate when LONG price reaches fibonacci threshold level', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 118,
          highestPrice: 119,
          fibonacciProjection: fibProjection,
        };
        const result = computeTrailingStopCore(input, fibConfig);
        expect(result).not.toBeNull();
      });

      it('should return progressive_trail when fibonacci thresholds enabled and progressive floor is best', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 119,
          highestPrice: 120,
          fibonacciProjection: fibProjection,
        };
        const result = computeTrailingStopCore(input, fibConfig);
        expect(result).not.toBeNull();
        expect(result!.reason).toBe('progressive_trail');
      });

      it('should include swing_trail in fibonacci mode candidates', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 119,
          highestPrice: 120,
          fibonacciProjection: fibProjection,
          swingPoints: [
            { price: 117, type: 'low' },
          ],
        };
        const result = computeTrailingStopCore(input, fibConfig);
        expect(result).not.toBeNull();
        expect(['progressive_trail', 'swing_trail']).toContain(result!.reason);
      });

      it('should include atr_trail in fibonacci mode candidates', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 119,
          highestPrice: 120,
          fibonacciProjection: fibProjection,
          atr: 0.3,
        };
        const result = computeTrailingStopCore(input, fibConfig);
        expect(result).not.toBeNull();
      });

      it('should respect shouldUpdateStopLoss in fibonacci mode', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 118,
          highestPrice: 119,
          fibonacciProjection: fibProjection,
          currentStopLoss: 120,
        };
        const result = computeTrailingStopCore(input, fibConfig);
        expect(result).toBeNull();
      });

      it('should use custom activationPercentLong', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 116,
          highestPrice: 117,
          fibonacciProjection: fibProjection,
        };
        const customConfig: TrailingStopCoreConfig = {
          ...fibConfig,
          activationPercentLong: 0.786,
        };
        const result = computeTrailingStopCore(input, customConfig);
        expect(result).not.toBeNull();
      });

      it('should handle SHORT with fibonacci thresholds', () => {
        const shortFibLevels = [
          { level: 0.786, price: 84.28, label: '78.6%' },
          { level: 0.886, price: 82.28, label: '88.6%' },
          { level: 1.272, price: 74.56, label: '127.2%' },
        ];
        const shortFibProjection = makeFibProjection(80, 100, shortFibLevels);

        const input: TrailingStopCoreInput = {
          entryPrice: 100,
          currentPrice: 82,
          currentStopLoss: null,
          side: 'SHORT',
          takeProfit: 80,
          fibonacciProjection: shortFibProjection,
          lowestPrice: 81,
        };
        const result = computeTrailingStopCore(input, fibConfig);
        expect(result).not.toBeNull();
      });
    });

    describe('config defaults', () => {
      it('should use default atrMultiplier of 2.0', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 118,
          takeProfit: 120,
          highestPrice: 119,
          atr: 2,
        };
        const result = computeTrailingStopCore(input, baseConfig);
        expect(result).not.toBeNull();
        assert(result!.reason === 'atr_trail');
        expect(result!.newStopLoss).toBeCloseTo(119 - 2 * 2, 4);
      });

      it('should use trailingDistancePercentLong for LONG', () => {
        const fibLevels = [
          { level: 0.886, price: 117.72, label: '88.6%' },
        ];
        const fibProjection = makeFibProjection(100, 120, fibLevels);
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 119,
          highestPrice: 120,
          fibonacciProjection: fibProjection,
        };
        const config: TrailingStopCoreConfig = {
          useFibonacciThresholds: true,
          trailingDistancePercentLong: 0.1,
        };
        const result = computeTrailingStopCore(input, config);
        expect(result).not.toBeNull();
        expect(result!.reason).toBe('progressive_trail');
      });

      it('should use trailingDistancePercentShort for SHORT', () => {
        const shortFibLevels = [
          { level: 0.786, price: 84.28, label: '78.6%' },
        ];
        const shortFibProjection = makeFibProjection(80, 100, shortFibLevels);
        const input: TrailingStopCoreInput = {
          entryPrice: 100,
          currentPrice: 82,
          currentStopLoss: null,
          side: 'SHORT',
          lowestPrice: 81,
          fibonacciProjection: shortFibProjection,
        };
        const config: TrailingStopCoreConfig = {
          useFibonacciThresholds: true,
          trailingDistancePercentShort: 0.1,
        };
        const result = computeTrailingStopCore(input, config);
        expect(result).not.toBeNull();
      });
    });

    describe('forceActivated', () => {
      it('should skip fibonacci threshold check when forceActivated is true', () => {
        const fibLevels = [
          { level: 0.886, price: 117.72, label: '88.6%' },
        ];
        const fibProjection = makeFibProjection(100, 120, fibLevels);
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 105,
          highestPrice: 106,
          fibonacciProjection: fibProjection,
        };
        const configWithoutForce: TrailingStopCoreConfig = {
          useFibonacciThresholds: true,
        };
        const resultWithout = computeTrailingStopCore(input, configWithoutForce);
        expect(resultWithout).toBeNull();

        const configWithForce: TrailingStopCoreConfig = {
          useFibonacciThresholds: true,
          forceActivated: true,
        };
        const resultWith = computeTrailingStopCore(input, configWithForce);
        expect(resultWith).not.toBeNull();
      });

      it('should return null when forceActivated is false and threshold not reached', () => {
        const fibLevels = [
          { level: 0.886, price: 117.72, label: '88.6%' },
        ];
        const fibProjection = makeFibProjection(100, 120, fibLevels);
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 105,
          highestPrice: 106,
          fibonacciProjection: fibProjection,
        };
        const config: TrailingStopCoreConfig = {
          useFibonacciThresholds: true,
          forceActivated: false,
        };
        const result = computeTrailingStopCore(input, config);
        expect(result).toBeNull();
      });

      it('should work without fibonacci data when forceActivated is true', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 110,
          highestPrice: 112,
          fibonacciProjection: null,
        };
        const config: TrailingStopCoreConfig = {
          useFibonacciThresholds: false,
          forceActivated: true,
        };
        const result = computeTrailingStopCore(input, config);
        expect(result).not.toBeNull();
      });

      it('should work for SHORT side when forceActivated is true', () => {
        const input: TrailingStopCoreInput = {
          entryPrice: 100,
          currentPrice: 90,
          currentStopLoss: null,
          side: 'SHORT',
          lowestPrice: 88,
          fibonacciProjection: null,
        };
        const config: TrailingStopCoreConfig = {
          useFibonacciThresholds: false,
          forceActivated: true,
        };
        const result = computeTrailingStopCore(input, config);
        expect(result).not.toBeNull();
      });

      it('should still respect shouldUpdateStopLoss with forceActivated', () => {
        const input: TrailingStopCoreInput = {
          ...baseInput,
          currentPrice: 110,
          highestPrice: 112,
          currentStopLoss: 115,
          fibonacciProjection: null,
        };
        const config: TrailingStopCoreConfig = {
          useFibonacciThresholds: false,
          forceActivated: true,
        };
        const result = computeTrailingStopCore(input, config);
        expect(result).toBeNull();
      });
    });
  });
});
