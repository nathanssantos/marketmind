import type { FibonacciProjectionData } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { calculateFibonacciPriceAtLevel, interpolateActivationPrice } from '../trailingStop';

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

describe('calculateFibonacciPriceAtLevel', () => {
  const fibProjection = makeFibProjection(100, 120);

  it('should calculate price for LONG at level <= 1', () => {
    const result = calculateFibonacciPriceAtLevel(fibProjection, 0.5, true);
    expect(result).toBeCloseTo(110, 6);
  });

  it('should calculate price for LONG at level > 1 (extension)', () => {
    const result = calculateFibonacciPriceAtLevel(fibProjection, 1.5, true);
    expect(result).toBeCloseTo(130, 6);
  });

  it('should calculate price for SHORT at level <= 1', () => {
    const result = calculateFibonacciPriceAtLevel(fibProjection, 0.5, false);
    expect(result).toBeCloseTo(110, 6);
  });

  it('should calculate price for SHORT at level > 1 (extension)', () => {
    const result = calculateFibonacciPriceAtLevel(fibProjection, 1.5, false);
    expect(result).toBeCloseTo(90, 6);
  });

  it('should return null for null projection', () => {
    expect(calculateFibonacciPriceAtLevel(null, 1.0, true)).toBeNull();
  });

  it('should return null when swingLow is missing', () => {
    const partial = { ...fibProjection, swingLow: undefined } as unknown as FibonacciProjectionData;
    expect(calculateFibonacciPriceAtLevel(partial, 1.0, true)).toBeNull();
  });

  it('should return null when range is 0', () => {
    const zeroRange = makeFibProjection(100, 100);
    expect(calculateFibonacciPriceAtLevel(zeroRange, 0.5, true)).toBeNull();
  });
});

describe('interpolateActivationPrice', () => {
  it('should return exact price when level matches', () => {
    const fib = makeFibProjection(100, 120, [
      { level: 0.886, price: 117.72, label: '88.6%' },
    ]);
    expect(interpolateActivationPrice(fib, 0.886)).toBe(117.72);
  });

  it('should interpolate between two levels', () => {
    const fib = makeFibProjection(100, 120, [
      { level: 0.786, price: 115.72, label: '78.6%' },
      { level: 1.0, price: 120, label: '100%' },
    ]);
    const result = interpolateActivationPrice(fib, 0.886);
    expect(result).not.toBeNull();
    const t = (0.886 - 0.786) / (1.0 - 0.786);
    const expected = 115.72 + t * (120 - 115.72);
    expect(result).toBeCloseTo(expected, 4);
  });

  it('should return lower bound price when activation level is below all levels', () => {
    const fib = makeFibProjection(100, 120, [
      { level: 0.786, price: 115.72, label: '78.6%' },
      { level: 1.0, price: 120, label: '100%' },
    ]);
    const result = interpolateActivationPrice(fib, 0.5);
    expect(result).toBe(115.72);
  });

  it('should return upper bound price when activation level is above all levels', () => {
    const fib = makeFibProjection(100, 120, [
      { level: 0.786, price: 115.72, label: '78.6%' },
      { level: 1.0, price: 120, label: '100%' },
    ]);
    const result = interpolateActivationPrice(fib, 1.5);
    expect(result).toBe(120);
  });

  it('should return null for null projection', () => {
    expect(interpolateActivationPrice(null, 0.886)).toBeNull();
  });

  it('should return null for projection with empty levels', () => {
    const fib = makeFibProjection(100, 120, []);
    expect(interpolateActivationPrice(fib, 0.886)).toBeNull();
  });

  it('should handle single level', () => {
    const fib = makeFibProjection(100, 120, [
      { level: 0.786, price: 115.72, label: '78.6%' },
    ]);
    expect(interpolateActivationPrice(fib, 0.786)).toBe(115.72);
  });
});
