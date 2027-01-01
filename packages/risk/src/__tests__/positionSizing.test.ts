import { describe, it, expect } from 'vitest';
import { roundQuantity, calculatePositionSize } from '../positionSizing';

describe('roundQuantity', () => {
  it('should round small quantities (< 1) to 5 decimals', () => {
    const result = roundQuantity(0.123456789);

    expect(result).toBe(0.12345);
  });

  it('should round medium quantities (1-10) to 3 decimals', () => {
    const result = roundQuantity(5.123456);

    expect(result).toBe(5.123);
  });

  it('should round large quantities (>= 10) to 2 decimals', () => {
    const result = roundQuantity(123.456789);

    expect(result).toBe(123.45);
  });

  it('should floor, not round up', () => {
    const result = roundQuantity(0.999999);

    expect(result).toBe(0.99999);
  });
});

describe('calculatePositionSize', () => {
  it('should calculate position size from exposure percent', () => {
    const result = calculatePositionSize(10000, 100, 10);

    expect(result.positionValue).toBe(1000);
    expect(result.quantity).toBe(10);
  });

  it('should calculate for high-priced assets', () => {
    const result = calculatePositionSize(10000, 45000, 10);

    expect(result.positionValue).toBe(1000);
    expect(result.quantity).toBeCloseTo(0.02222, 4);
  });

  it('should round quantity appropriately', () => {
    const result = calculatePositionSize(10000, 45678.12, 15);

    expect(result.positionValue).toBe(1500);
    expect(result.quantity).toBe(0.03283);
  });
});
