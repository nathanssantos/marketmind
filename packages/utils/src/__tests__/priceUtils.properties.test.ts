import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDecimal } from '../priceUtils';

const positiveDoubleArb = fc.double({ min: 0.01, max: 1000000, noNaN: true });

describe('Property-Based Testing: Price Utils', () => {
  describe('parseDecimal Properties', () => {
    it('should be identity for number input', () => {
      fc.assert(
        fc.property(positiveDoubleArb, (price) => {
          expect(parseDecimal(price)).toBe(price);
        }),
        { numRuns: 100 }
      );
    });

    it('should parse string back to original number (within precision)', () => {
      fc.assert(
        fc.property(positiveDoubleArb, (price) => {
          const str = price.toFixed(8);
          const parsed = parseDecimal(str);
          expect(Math.abs(parsed - price)).toBeLessThan(0.00000001);
        }),
        { numRuns: 100 }
      );
    });
  });
});
