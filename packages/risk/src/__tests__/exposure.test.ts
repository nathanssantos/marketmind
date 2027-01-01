import { describe, it, expect } from 'vitest';
import {
  calculateDynamicExposure,
  calculatePositionExposure,
  calculateMaxPositionValue,
  calculateMaxDailyLoss,
  calculateDrawdownPercent,
  canOpenNewPosition,
} from '../exposure';

describe('calculateDynamicExposure', () => {
  const defaultConfig = {
    positionSizePercent: 10,
    maxPositionSizePercent: 10,
    maxConcurrentPositions: 5,
  };

  it('should calculate exposure based on position size percent', () => {
    const result = calculateDynamicExposure(10000, defaultConfig);

    expect(result.exposurePerWatcher).toBe(10);
    expect(result.maxPositionValue).toBe(1000);
    expect(result.maxTotalExposure).toBe(5000);
  });

  it('should scale with wallet balance', () => {
    const result = calculateDynamicExposure(20000, defaultConfig);

    expect(result.exposurePerWatcher).toBe(10);
    expect(result.maxPositionValue).toBe(2000);
    expect(result.maxTotalExposure).toBe(10000);
  });

  it('should handle higher position size percent', () => {
    const highPercentConfig = { ...defaultConfig, positionSizePercent: 15 };
    const result = calculateDynamicExposure(10000, highPercentConfig);

    expect(result.exposurePerWatcher).toBe(15);
    expect(result.maxPositionValue).toBe(1500);
    expect(result.maxTotalExposure).toBe(7500);
  });

  it('should calculate max total exposure based on max concurrent positions', () => {
    const morePositionsConfig = { ...defaultConfig, maxConcurrentPositions: 10 };
    const result = calculateDynamicExposure(10000, morePositionsConfig);

    expect(result.exposurePerWatcher).toBe(10);
    expect(result.maxPositionValue).toBe(1000);
    expect(result.maxTotalExposure).toBe(10000);
  });
});

describe('calculatePositionExposure', () => {
  it('should calculate total exposure from positions', () => {
    const positions = [
      { entryPrice: 100, quantity: 10 },
      { entryPrice: 50, quantity: 20 },
    ];

    const result = calculatePositionExposure(positions);

    expect(result).toBe(2000);
  });

  it('should return 0 for empty positions', () => {
    const result = calculatePositionExposure([]);

    expect(result).toBe(0);
  });

  it('should handle single position', () => {
    const positions = [{ entryPrice: 45000, quantity: 0.1 }];

    const result = calculatePositionExposure(positions);

    expect(result).toBe(4500);
  });
});

describe('calculateMaxPositionValue', () => {
  it('should calculate max position value', () => {
    const result = calculateMaxPositionValue(10000, 15);

    expect(result).toBe(1500);
  });

  it('should handle 100% position size', () => {
    const result = calculateMaxPositionValue(10000, 100);

    expect(result).toBe(10000);
  });
});

describe('calculateMaxDailyLoss', () => {
  it('should calculate max daily loss', () => {
    const result = calculateMaxDailyLoss(10000, 5);

    expect(result).toBe(500);
  });
});

describe('calculateDrawdownPercent', () => {
  it('should calculate drawdown percentage', () => {
    const result = calculateDrawdownPercent(10000, 8500);

    expect(result).toBe(15);
  });

  it('should return 0 for initial balance <= 0', () => {
    const result = calculateDrawdownPercent(0, 1000);

    expect(result).toBe(0);
  });

  it('should return 0 when current equals initial', () => {
    const result = calculateDrawdownPercent(10000, 10000);

    expect(result).toBe(0);
  });

  it('should handle negative drawdown (profit)', () => {
    const result = calculateDrawdownPercent(10000, 11000);

    expect(result).toBe(-10);
  });
});

describe('canOpenNewPosition', () => {
  it('should allow position within limits', () => {
    const result = canOpenNewPosition(5000, 2000, 10000);

    expect(result.allowed).toBe(true);
    expect(result.reason).toBeUndefined();
  });

  it('should reject position exceeding limits', () => {
    const result = canOpenNewPosition(8000, 3000, 10000);

    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('would exceed max');
  });

  it('should allow position at exact limit', () => {
    const result = canOpenNewPosition(7000, 3000, 10000);

    expect(result.allowed).toBe(true);
  });
});
