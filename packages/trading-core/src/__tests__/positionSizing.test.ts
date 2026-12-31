import { describe, it, expect } from 'vitest';
import { calculateKellyPercentage, calculateOptimalKellyFraction, roundQuantity, calculateAdaptiveSize } from '../positionSizing';

describe('Kelly Criterion', () => {
  describe('calculateKellyPercentage', () => {
    it('should calculate Kelly percentage correctly', () => {
      const result = calculateKellyPercentage(0.6, 2.0);
      expect(result).toBeCloseTo(40, 0);
    });

    it('should return negative for losing strategy', () => {
      const result = calculateKellyPercentage(0.3, 1.0);
      expect(result).toBeLessThan(0);
    });
  });

  describe('calculateOptimalKellyFraction', () => {
    it('should increase fraction for good win rate', () => {
      const base = calculateOptimalKellyFraction(0.5, 1.5, 10);
      const good = calculateOptimalKellyFraction(0.6, 1.5, 10);
      expect(good).toBeGreaterThanOrEqual(base);
    });

    it('should decrease fraction for high drawdown', () => {
      const low = calculateOptimalKellyFraction(0.5, 1.5, 5);
      const high = calculateOptimalKellyFraction(0.5, 1.5, 25);
      expect(high).toBeLessThan(low);
    });
  });
});

describe('Simple Position Sizing', () => {
  describe('roundQuantity', () => {
    it('should round small quantities to 5 decimals', () => {
      const result = roundQuantity(0.123456789);
      expect(result).toBe(0.12345);
    });

    it('should round medium quantities to 3 decimals', () => {
      const result = roundQuantity(5.123456);
      expect(result).toBe(5.123);
    });

    it('should round large quantities to 2 decimals', () => {
      const result = roundQuantity(100.126);
      expect(result).toBe(100.12);
    });
  });
});

describe('Adaptive Size', () => {
  describe('calculateAdaptiveSize', () => {
    it('should reduce size during drawdown', () => {
      const result = calculateAdaptiveSize(10, {
        drawdownPercent: 20,
        volatilityLevel: 'normal',
        consecutiveLosses: 0,
        consecutiveWins: 0,
      });
      expect(result.adjustedPercent).toBeLessThan(10);
    });

    it('should reduce size for high volatility', () => {
      const result = calculateAdaptiveSize(10, {
        drawdownPercent: 0,
        volatilityLevel: 'high',
        consecutiveLosses: 0,
        consecutiveWins: 0,
      });
      expect(result.adjustedPercent).toBeLessThan(10);
    });

    it('should reduce size for loss streak', () => {
      const result = calculateAdaptiveSize(10, {
        drawdownPercent: 0,
        volatilityLevel: 'normal',
        consecutiveLosses: 4,
        consecutiveWins: 0,
      });
      expect(result.adjustedPercent).toBeLessThan(10);
    });

    it('should increase size for win streak (with low drawdown)', () => {
      const result = calculateAdaptiveSize(10, {
        drawdownPercent: 2,
        volatilityLevel: 'normal',
        consecutiveLosses: 0,
        consecutiveWins: 5,
      });
      expect(result.adjustedPercent).toBeGreaterThanOrEqual(10);
    });
  });
});
