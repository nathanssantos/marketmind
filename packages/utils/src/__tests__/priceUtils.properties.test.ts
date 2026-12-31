import * as fc from 'fast-check';
import { describe, it } from 'vitest';
import { parsePrice } from '../priceUtils';

const positiveDoubleArb = fc.double({ min: 0.01, max: 1000000, noNaN: true });
const priceStringArb = positiveDoubleArb.map((n) => n.toFixed(8));

describe('Property-Based Testing: Price Utils', () => {
  describe('parsePrice Properties', () => {
    it('should be identity for number input', () => {
      fc.assert(
        fc.property(positiveDoubleArb, (price) => {
          return parsePrice(price) === price;
        }),
        { numRuns: 100 }
      );
    });

    it('should parse string back to original number (within precision)', () => {
      fc.assert(
        fc.property(positiveDoubleArb, (price) => {
          const str = price.toFixed(8);
          const parsed = parsePrice(str);
          return Math.abs(parsed - price) < 0.00000001;
        }),
        { numRuns: 100 }
      );
    });
  });
});
