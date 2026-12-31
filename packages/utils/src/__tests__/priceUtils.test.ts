import { describe, expect, it } from 'vitest';
import { parsePrice, parseQty, roundTradingQty } from '../priceUtils';

describe('priceUtils', () => {
  describe('parsePrice', () => {
    it('should parse string price to number', () => {
      expect(parsePrice('100.50')).toBe(100.5);
    });

    it('should return number as is', () => {
      expect(parsePrice(100.5)).toBe(100.5);
    });

    it('should handle small decimals', () => {
      expect(parsePrice('0.00001234')).toBe(0.00001234);
    });
  });

  describe('parseQty', () => {
    it('should parse string qty to number', () => {
      expect(parseQty('1.5')).toBe(1.5);
    });

    it('should return number as is', () => {
      expect(parseQty(1.5)).toBe(1.5);
    });
  });

  describe('roundTradingQty', () => {
    describe('without stepSize (digit-bucket fallback)', () => {
      it('floors qty >= 100 to 0 decimals (truncate, never round up)', () => {
        // 123.99 → "123" (NOT "124" — that would over-allocate above 100%).
        expect(roundTradingQty(123.99)).toBe('123');
        expect(roundTradingQty(100.5)).toBe('100');
      });

      it('floors qty in [1, 100) to 2 decimals', () => {
        // 1.999999 → "1.99" (toFixed(2) would have given "2.00", overshooting).
        expect(roundTradingQty(1.999999)).toBe('1.99');
        expect(roundTradingQty(50.555)).toBe('50.55');
      });

      it('floors qty in [0.001, 1) to 4 decimals', () => {
        // 0.46599999 → "0.4659" (NOT "0.4660" — that would over-allocate vs 100%).
        expect(roundTradingQty(0.46599999)).toBe('0.4659');
        expect(roundTradingQty(0.0015)).toBe('0.0015');
      });

      it('floors qty < 0.001 to 6 decimals', () => {
        expect(roundTradingQty(0.000123999)).toBe('0.000123');
      });

      it('handles zero / negative / non-finite qty gracefully', () => {
        expect(roundTradingQty(0)).toBe('0.000000');
        expect(roundTradingQty(-5)).toBe('0.000000');
        expect(roundTradingQty(NaN)).toBe('0.000000');
        expect(roundTradingQty(Infinity)).toBe('0.000000');
      });
    });

    describe('with stepSize (snaps to exchange LOT_SIZE)', () => {
      it('snaps to BTCUSDT futures stepSize=0.001', () => {
        expect(roundTradingQty(0.46599, 0.001)).toBe('0.465');
        expect(roundTradingQty(0.001, 0.001)).toBe('0.001');
        expect(roundTradingQty(0.0019, 0.001)).toBe('0.001');
      });

      it('snaps to ETHUSDT stepSize=0.01', () => {
        expect(roundTradingQty(1.2345, 0.01)).toBe('1.23');
        expect(roundTradingQty(0.0099, 0.01)).toBe('0.00');
      });

      it('snaps to integer stepSize=1 (e.g. low-precision symbols)', () => {
        expect(roundTradingQty(123.99, 1)).toBe('123');
      });

      it('returns 0.000 when qty < stepSize', () => {
        expect(roundTradingQty(0.0005, 0.001)).toBe('0.000');
      });

      it('falls through to digit-bucket fallback for stepSize <= 0', () => {
        expect(roundTradingQty(0.46599, 0)).toBe('0.4659');
        expect(roundTradingQty(0.46599, -1)).toBe('0.4659');
      });

      it('precision derived from stepSize handles e.g. 0.0001', () => {
        expect(roundTradingQty(0.12345678, 0.0001)).toBe('0.1234');
      });

      it('regression: 100% sizing never overshoots after step snap', () => {
        // User wants 100% of $5000 at 10x leverage, market price $80,500:
        //   qty = (5000 * 10) / 80500 = 0.62111801...
        // With stepSize=0.001, must FLOOR to 0.621 (not round to 0.622),
        // so the submitted qty consumes <= the requested margin × leverage.
        const balance = 5000;
        const leverage = 10;
        const price = 80500;
        const requestedQty = (balance * leverage) / price;
        const snapped = roundTradingQty(requestedQty, 0.001);
        expect(snapped).toBe('0.621');
        expect(parseFloat(snapped) * price).toBeLessThanOrEqual(balance * leverage);
      });
    });
  });
});
