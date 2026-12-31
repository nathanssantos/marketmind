import * as fc from 'fast-check';
import { describe, it } from 'vitest';
import { roundQuantity, calculatePositionSize } from '../positionSizing';




describe('Property-Based Testing: Position Sizing', () => {

  describe('roundQuantity Properties', () => {
    it('should always return a value less than or equal to input', () => {
      fc.assert(
        fc.property(fc.double({ min: 0.00001, max: 1000000, noNaN: true }), (qty) => {
          const result = roundQuantity(qty);
          return result <= qty + 0.000001;
        }),
        { numRuns: 100 }
      );
    });

    it('should always return a positive value for positive input', () => {
      fc.assert(
        fc.property(fc.double({ min: 0.00001, max: 1000000, noNaN: true }), (qty) => {
          const result = roundQuantity(qty);
          return result >= 0;
        }),
        { numRuns: 100 }
      );
    });

    it('should have correct precision based on magnitude', () => {
      fc.assert(
        fc.property(fc.double({ min: 0.00001, max: 1000000, noNaN: true }), (qty) => {
          const result = roundQuantity(qty);
          const resultStr = result.toString();
          const decimals = resultStr.includes('.') ? resultStr.split('.')[1]?.length ?? 0 : 0;

          if (qty < 1) return decimals <= 5;
          if (qty < 10) return decimals <= 3;
          return decimals <= 2;
        }),
        { numRuns: 100 }
      );
    });
  });

  describe('calculatePositionSize Properties', () => {
    it('should never exceed account equity', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 100, max: 10000000, noNaN: true }),
          fc.double({ min: 0.01, max: 100000, noNaN: true }),
          fc.double({ min: 0.1, max: 100, noNaN: true }),
          (equity, entryPrice, exposurePercent) => {
            const result = calculatePositionSize(equity, entryPrice, exposurePercent);
            return result.positionValue <= equity * (exposurePercent / 100) + 0.01;
          }
        ),
        { numRuns: 100 }
      );
    });

    it('should calculate positionValue correctly', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 100, max: 10000000, noNaN: true }),
          fc.double({ min: 0.01, max: 100000, noNaN: true }),
          fc.double({ min: 0.1, max: 100, noNaN: true }),
          (equity, entryPrice, exposurePercent) => {
            const result = calculatePositionSize(equity, entryPrice, exposurePercent);
            const expectedPositionValue = (equity * exposurePercent) / 100;
            return Math.abs(result.positionValue - expectedPositionValue) < 0.01;
          }
        ),
        { numRuns: 100 }
      );
    });

    it('should have quantity that approximates positionValue / entryPrice', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 1000, max: 10000000, noNaN: true }),
          fc.double({ min: 1, max: 100000, noNaN: true }),
          fc.double({ min: 1, max: 50, noNaN: true }),
          (equity, entryPrice, exposurePercent) => {
            const result = calculatePositionSize(equity, entryPrice, exposurePercent);
            const expectedQuantity = result.positionValue / entryPrice;
            return Math.abs(result.quantity - roundQuantity(expectedQuantity)) < 0.00001;
          }
        ),
        { numRuns: 100 }
      );
    });

    it('should scale linearly with exposure percent', () => {
      fc.assert(
        fc.property(
          fc.double({ min: 1000, max: 10000000, noNaN: true }),
          fc.double({ min: 1, max: 100000, noNaN: true }),
          fc.double({ min: 1, max: 25, noNaN: true }),
          (equity, entryPrice, exposurePercent) => {
            const result1 = calculatePositionSize(equity, entryPrice, exposurePercent);
            const result2 = calculatePositionSize(equity, entryPrice, exposurePercent * 2);
            return Math.abs(result2.positionValue / result1.positionValue - 2) < 0.001;
          }
        ),
        { numRuns: 100 }
      );
    });
  });
});
