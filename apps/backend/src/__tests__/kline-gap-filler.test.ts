import { describe, expect, it } from 'vitest';
import { getIntervalMilliseconds } from '../services/binance/binance-historical';

describe('KlineGapFiller Utilities', () => {
  describe('getIntervalMilliseconds', () => {
    it('should return correct milliseconds for 1m interval', () => {
      expect(getIntervalMilliseconds('1m')).toBe(60000);
    });

    it('should return correct milliseconds for 5m interval', () => {
      expect(getIntervalMilliseconds('5m')).toBe(300000);
    });

    it('should return correct milliseconds for 15m interval', () => {
      expect(getIntervalMilliseconds('15m')).toBe(900000);
    });

    it('should return correct milliseconds for 30m interval', () => {
      expect(getIntervalMilliseconds('30m')).toBe(1800000);
    });

    it('should return correct milliseconds for 1h interval', () => {
      expect(getIntervalMilliseconds('1h')).toBe(3600000);
    });

    it('should return correct milliseconds for 4h interval', () => {
      expect(getIntervalMilliseconds('4h')).toBe(14400000);
    });

    it('should return correct milliseconds for 1d interval', () => {
      expect(getIntervalMilliseconds('1d')).toBe(86400000);
    });

    it('should return correct milliseconds for 1w interval', () => {
      expect(getIntervalMilliseconds('1w')).toBe(604800000);
    });

    it('should return default 60000ms for unknown interval', () => {
      expect(getIntervalMilliseconds('unknown' as any)).toBe(60000);
    });
  });
});
