import type { Interval } from '@marketmind/types';
import { describe, expect, it, vi } from 'vitest';
import { getIntervalMilliseconds } from '../services/binance/binance-historical';

vi.mock('binance-api-node', () => ({
  default: vi.fn(() => ({
    candles: vi.fn(),
  })),
}));

describe('Binance Historical Klines', () => {
  describe('getIntervalMilliseconds', () => {
    it('should return correct milliseconds for 1m interval', () => {
      expect(getIntervalMilliseconds('1m' as Interval)).toBe(60000);
    });

    it('should return correct milliseconds for 1h interval', () => {
      expect(getIntervalMilliseconds('1h' as Interval)).toBe(3600000);
    });

    it('should return correct milliseconds for 1d interval', () => {
      expect(getIntervalMilliseconds('1d' as Interval)).toBe(86400000);
    });

    it('should return default for unknown interval', () => {
      expect(getIntervalMilliseconds('invalid' as Interval)).toBe(60000);
    });
  });
});
