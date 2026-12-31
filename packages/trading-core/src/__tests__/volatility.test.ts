import { describe, it, expect } from 'vitest';
import { calculateATRPercent, getVolatilityProfile } from '../volatility';

describe('calculateATRPercent', () => {
  it('should calculate ATR percentage correctly', () => {
    expect(calculateATRPercent(100, 10000)).toBe(1);
    expect(calculateATRPercent(200, 10000)).toBe(2);
    expect(calculateATRPercent(50, 10000)).toBe(0.5);
  });

  it('should return 0 for zero price', () => {
    expect(calculateATRPercent(100, 0)).toBe(0);
  });

  it('should return 0 for negative price', () => {
    expect(calculateATRPercent(100, -100)).toBe(0);
  });
});

describe('getVolatilityProfile', () => {
  it('should return LOW profile for ATR < 1%', () => {
    const profile = getVolatilityProfile(0.5);
    expect(profile.level).toBe('LOW');
    expect(profile.atrMultiplier).toBe(2.0);
  });

  it('should return MEDIUM profile for ATR 1-2%', () => {
    const profile = getVolatilityProfile(1.5);
    expect(profile.level).toBe('MEDIUM');
    expect(profile.atrMultiplier).toBe(2.5);
  });

  it('should return HIGH profile for ATR 2-3%', () => {
    const profile = getVolatilityProfile(2.5);
    expect(profile.level).toBe('HIGH');
    expect(profile.atrMultiplier).toBe(3.0);
  });

  it('should return VERY_HIGH profile for ATR 3-4%', () => {
    const profile = getVolatilityProfile(3.5);
    expect(profile.level).toBe('VERY_HIGH');
    expect(profile.atrMultiplier).toBe(3.5);
  });

  it('should return EXTREME profile for ATR >= 4%', () => {
    const profile = getVolatilityProfile(5.0);
    expect(profile.level).toBe('EXTREME');
  });

  it('should include atrPercent in profile', () => {
    const profile = getVolatilityProfile(2.5);
    expect(profile.atrPercent).toBe(2.5);
  });

  it('should accept SPOT market option', () => {
    const profile = getVolatilityProfile(1.5, { marketType: 'SPOT' });
    expect(profile.level).toBe('MEDIUM');
  });

  it('should accept FUTURES market option', () => {
    const profile = getVolatilityProfile(1.5, { marketType: 'FUTURES' });
    expect(profile.level).toBe('MEDIUM');
  });
});
