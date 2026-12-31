import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../../db', () => ({
  db: {
    query: {
      klines: { findMany: vi.fn() },
    },
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(),
        })),
      })),
    })),
  },
}));

vi.mock('../../../db/schema', () => ({
  autoTradingConfig: { walletId: 'walletId' },
  klines: {
    symbol: 'symbol',
    interval: 'interval',
    marketType: 'marketType',
    openTime: 'openTime',
  },
}));

vi.mock('drizzle-orm', () => ({
  and: vi.fn((...args: unknown[]) => args),
  desc: vi.fn((col: unknown) => col),
  eq: vi.fn((col: unknown, val: unknown) => ({ col, val })),
}));

vi.mock('../../../constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../constants')>()),
  AUTO_TRADING_CACHE: {
    DEFAULT_TTL_MS: 60_000,
    CONFIG_TTL_MS: 30_000,
    FUNDING_RATE_TTL_MS: 300_000,
  },
  KLINE_FILL_MAX_WAIT_MS: 5_000,
}));

vi.mock('../../klines/kline-prefetch', () => ({
  prefetchKlines: vi.fn().mockResolvedValue({ success: true, downloaded: 0, totalInDb: 0, gaps: 0, alreadyComplete: true }),
}));

vi.mock('../../kline-maintenance', () => ({
  getKlineMaintenance: () => ({ forceCheckSymbol: vi.fn().mockReturnValue(new Promise(() => {})) }),
}));

vi.mock('../../../logging/logger', () => ({ logger: { warn: vi.fn() } }));

import { prefetchKlines } from '../../klines/kline-prefetch';
import { logger } from '../../../logging/logger';
import { CacheManager } from '../cache-manager';
import { db } from '../../../db';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const storeNewestOpenedAt = (openTime: number, intervalMs = MINUTE): void => {
  vi.mocked(db.query.klines.findMany).mockResolvedValue([{
    symbol: 'BTCUSDT', interval: '1m', openTime: new Date(openTime), closeTime: new Date(openTime + intervalMs - 1),
    open: '100', high: '101', low: '99', close: '100', volume: '1000',
  }] as never);
};

describe('CacheManager', () => {
  let manager: CacheManager;

  beforeEach(() => {
    vi.useFakeTimers();
    manager = new CacheManager();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  describe('isCacheValid', () => {
    it('should return false for undefined entry', () => {
      expect(manager.isCacheValid(undefined)).toBe(false);
    });

    it('should return true for fresh entry', () => {
      const entry = { data: 'test', timestamp: Date.now() };
      expect(manager.isCacheValid(entry)).toBe(true);
    });

    it('should return false for expired entry', () => {
      const entry = { data: 'test', timestamp: Date.now() };
      vi.advanceTimersByTime(60_001);
      expect(manager.isCacheValid(entry)).toBe(false);
    });

    it('should use custom TTL', () => {
      const entry = { data: 'test', timestamp: Date.now() };
      vi.advanceTimersByTime(5000);
      expect(manager.isCacheValid(entry, 3000)).toBe(false);
      expect(manager.isCacheValid(entry, 10000)).toBe(true);
    });
  });

  describe('getBtcKlines', () => {
    it('holds a forming candle until the moment it closes', async () => {
      storeNewestOpenedAt(MINUTE);
      vi.setSystemTime(MINUTE + 10_000);

      const first = await manager.getBtcKlines('1m');
      vi.setSystemTime(2 * MINUTE - 1);
      expect(await manager.getBtcKlines('1m')).toEqual(first);
      expect(db.query.klines.findMany).toHaveBeenCalledTimes(1);

      vi.setSystemTime(2 * MINUTE);
      await manager.getBtcKlines('1m');
      expect(db.query.klines.findMany).toHaveBeenCalledTimes(2);
    });

    it('holds closed candles until the next one closes, far longer than a minute', async () => {
      storeNewestOpenedAt(0, 4 * HOUR);
      vi.setSystemTime(5 * HOUR);

      await manager.getBtcKlines('4h');
      vi.setSystemTime(8 * HOUR - 1);
      await manager.getBtcKlines('4h');
      expect(db.query.klines.findMany).toHaveBeenCalledTimes(1);

      vi.setSystemTime(8 * HOUR);
      await manager.getBtcKlines('4h');
      expect(db.query.klines.findMany).toHaveBeenCalledTimes(2);
    });

    it('does not hold candles that are already behind', async () => {
      storeNewestOpenedAt(0);
      vi.setSystemTime(10 * MINUTE);

      await manager.getBtcKlines('1m');
      await manager.getBtcKlines('1m');

      expect(db.query.klines.findMany).toHaveBeenCalledTimes(2);
    });

    it('serves concurrent readers with one read', async () => {
      storeNewestOpenedAt(MINUTE);
      vi.setSystemTime(MINUTE + 10_000);

      const reads = await Promise.all([manager.getBtcKlines('1m'), manager.getBtcKlines('1m'), manager.getBtcKlines('1m')]);

      expect(db.query.klines.findMany).toHaveBeenCalledTimes(1);
      expect(reads[2]).toBe(reads[0]);
    });

    it('does not hand a read started before a candle closed to a reader that comes after', async () => {
      storeNewestOpenedAt(MINUTE);
      vi.setSystemTime(2 * MINUTE - 1);
      const before = manager.getBtcKlines('1m');
      vi.setSystemTime(2 * MINUTE);

      await Promise.all([before, manager.getBtcKlines('1m')]);

      expect(db.query.klines.findMany).toHaveBeenCalledTimes(2);
    });

    it('does not keep a read that was under way when the caches were cleared', async () => {
      storeNewestOpenedAt(MINUTE);
      vi.setSystemTime(MINUTE + 10_000);
      const underWay = manager.getBtcKlines('1m');
      manager.clearAll();
      await underWay;

      await manager.getBtcKlines('1m');

      expect(db.query.klines.findMany).toHaveBeenCalledTimes(2);
    });

    it('reads again after a read that failed', async () => {
      vi.mocked(db.query.klines.findMany).mockRejectedValueOnce(new Error('gone'));
      await expect(manager.getBtcKlines('1m')).rejects.toThrow('gone');

      storeNewestOpenedAt(MINUTE);
      expect(await manager.getBtcKlines('1m')).toHaveLength(1);
    });

    it('should use separate cache keys for different intervals', async () => {
      vi.mocked(db.query.klines.findMany).mockResolvedValue([] as never);

      await manager.getBtcKlines('1h');
      await manager.getBtcKlines('4h');

      expect(db.query.klines.findMany).toHaveBeenCalledTimes(2);
    });

    it('should use separate cache keys for different market types', async () => {
      vi.mocked(db.query.klines.findMany).mockResolvedValue([] as never);

      await manager.getBtcKlines('1h', 'FUTURES');
      await manager.getBtcKlines('1h', 'SPOT');

      expect(db.query.klines.findMany).toHaveBeenCalledTimes(2);
    });

    it('should handle null optional fields with defaults', async () => {
      vi.mocked(db.query.klines.findMany).mockResolvedValueOnce(
        [{ symbol: 'BTCUSDT', interval: '1h', openTime: new Date(1000), closeTime: new Date(2000), open: '100', high: '101', low: '99', close: '100', volume: '1000', quoteVolume: null, trades: null, takerBuyBaseVolume: null, takerBuyQuoteVolume: null }] as never
      );

      const result = await manager.getBtcKlines('1h');
      expect(result[0]!.quoteVolume).toBe('0');
      expect(result[0]!.trades).toBe(0);
      expect(result[0]!.takerBuyBaseVolume).toBe('0');
      expect(result[0]!.takerBuyQuoteVolume).toBe('0');
    });
  });

  describe('getHtfKlines', () => {
    it('should fetch and cache HTF klines', async () => {
      storeNewestOpenedAt(0, 4 * HOUR);
      vi.setSystemTime(5 * HOUR);

      await manager.getHtfKlines({ symbol: 'ETHUSDT', interval: '4h', marketType: 'FUTURES', exchange: 'BINANCE' });
      await manager.getHtfKlines({ symbol: 'ETHUSDT', interval: '4h', marketType: 'FUTURES', exchange: 'BINANCE' });

      expect(db.query.klines.findMany).toHaveBeenCalledTimes(1);
    });

    it('should use separate keys for different symbols', async () => {
      vi.mocked(db.query.klines.findMany).mockResolvedValue([] as never);

      await manager.getHtfKlines({ symbol: 'ETHUSDT', interval: '4h', marketType: 'FUTURES', exchange: 'BINANCE' });
      await manager.getHtfKlines({ symbol: 'BTCUSDT', interval: '4h', marketType: 'FUTURES', exchange: 'BINANCE' });

      expect(db.query.klines.findMany).toHaveBeenCalledTimes(2);
    });
  });

  describe('a fill that does not answer', () => {
    const NEWEST_CLOSED = Date.UTC(2026, 5, 10, 8);
    const CLOSE_TIME = Date.UTC(2026, 5, 10, 12) - 1;
    const storedKline = { symbol: 'ETHUSDT', interval: '4h', openTime: new Date(NEWEST_CLOSED), closeTime: new Date(CLOSE_TIME), open: '100', high: '101', low: '99', close: '100', volume: '1000' };

    it.each([
      ['higher timeframe', (cache: CacheManager) => cache.getHtfKlines({ symbol: 'ETHUSDT', interval: '4h', marketType: 'FUTURES', exchange: 'BINANCE' })],
      ['BTC', (cache: CacheManager) => cache.getBtcKlines('4h', 'FUTURES')],
    ])('holds the %s read back for the maximum wait only, then the stored candles are read', async (_, read) => {
      vi.setSystemTime(CLOSE_TIME + 3_000);
      vi.mocked(prefetchKlines).mockReturnValueOnce(new Promise(() => {}));
      vi.mocked(db.query.klines.findMany).mockResolvedValue([storedKline] as never);
      const answered = vi.fn();
      void read(manager).then(answered);

      await vi.advanceTimersByTimeAsync(4_999);
      expect(answered).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      expect(answered).toHaveBeenCalledWith([expect.objectContaining({ close: '100', closeTime: CLOSE_TIME })]);
      expect(logger.warn).toHaveBeenCalledWith(
        expect.objectContaining({ interval: '4h', newestStoredCloseTime: new Date(CLOSE_TIME).toISOString() }),
        expect.any(String),
      );
    });
  });

  describe('getCachedConfig', () => {
    const createMockSelect = (config: unknown) => {
      const limitFn = vi.fn().mockResolvedValue(config ? [config] : []);
      const whereFn = vi.fn(() => ({ limit: limitFn }));
      const fromFn = vi.fn(() => ({ where: whereFn }));
      vi.mocked(db.select).mockReturnValue({ from: fromFn } as never);
      return { limitFn, whereFn, fromFn };
    };

    it('should return cached config on cache hit', async () => {
      const config = { walletId: 'w1', enabled: true };
      createMockSelect(config);

      await manager.getCachedConfig('w1');
      const result = await manager.getCachedConfig('w1');

      expect(result).toEqual(config);
      expect(db.select).toHaveBeenCalledTimes(1);
    });

    it('should fetch from DB on cache miss', async () => {
      const config = { walletId: 'w1', enabled: true };
      createMockSelect(config);

      const result = await manager.getCachedConfig('w1');
      expect(result).toEqual(config);
      expect(db.select).toHaveBeenCalledTimes(1);
    });

    it('should return null when config not found', async () => {
      createMockSelect(null);

      const result = await manager.getCachedConfig('nonexistent');
      expect(result).toBeNull();
    });

    it('should track cache hits and misses', async () => {
      const config = { walletId: 'w1' };
      createMockSelect(config);

      await manager.getCachedConfig('w1');
      await manager.getCachedConfig('w1');

      const metrics = manager.getMetrics();
      expect(metrics.misses).toBe(1);
      expect(metrics.hits).toBe(1);
    });

    it('should refetch when config cache expires', async () => {
      const config = { walletId: 'w1' };
      createMockSelect(config);

      await manager.getCachedConfig('w1');
      vi.advanceTimersByTime(30_001);
      await manager.getCachedConfig('w1');

      expect(db.select).toHaveBeenCalledTimes(2);
    });
  });

  describe('getFundingRate', () => {
    it('keeps the rate until the next five minute close', async () => {
      const read = vi.fn().mockResolvedValue(0.01);
      vi.setSystemTime(4 * MINUTE);

      await manager.getFundingRate('ETHUSDT', read);
      vi.setSystemTime(5 * MINUTE - 1);
      expect(await manager.getFundingRate('ETHUSDT', read)).toBe(0.01);
      expect(read).toHaveBeenCalledTimes(1);

      vi.setSystemTime(5 * MINUTE);
      await manager.getFundingRate('ETHUSDT', read);
      expect(read).toHaveBeenCalledTimes(2);
    });

    it('serves concurrent readers with one read', async () => {
      const read = vi.fn().mockResolvedValue(0.01);

      expect(await Promise.all([manager.getFundingRate('ETHUSDT', read), manager.getFundingRate('ETHUSDT', read)])).toEqual([0.01, 0.01]);
      expect(read).toHaveBeenCalledTimes(1);
    });

    it('asks again when there was no rate', async () => {
      const read = vi.fn().mockResolvedValue(null);

      await manager.getFundingRate('ETHUSDT', read);
      await manager.getFundingRate('ETHUSDT', read);

      expect(read).toHaveBeenCalledTimes(2);
    });
  });

  describe('preloadConfig', () => {
    it('should preload config and track metrics', () => {
      const config = { walletId: 'w1', enabled: true };
      manager.preloadConfig('w1', config as never);

      const metrics = manager.getMetrics();
      expect(metrics.preloads).toBe(1);
    });

    it('should return preloaded config on getCachedConfig', async () => {
      const config = { walletId: 'w1', enabled: true };
      manager.preloadConfig('w1', config as never);

      const result = await manager.getCachedConfig('w1');
      expect(result).toEqual(config);
    });
  });

  describe('invalidateConfig', () => {
    it('should remove config from cache', async () => {
      const config = { walletId: 'w1', enabled: true };
      manager.preloadConfig('w1', config as never);
      manager.invalidateConfig('w1');

      const createMockSelect = (cfg: unknown) => {
        const limitFn = vi.fn().mockResolvedValue(cfg ? [cfg] : []);
        const whereFn = vi.fn(() => ({ limit: limitFn }));
        const fromFn = vi.fn(() => ({ where: whereFn }));
        vi.mocked(db.select).mockReturnValue({ from: fromFn } as never);
      };
      createMockSelect(config);

      await manager.getCachedConfig('w1');
      expect(db.select).toHaveBeenCalled();
    });
  });

  describe('clearAll', () => {
    it('should clear all caches', async () => {
      const read = vi.fn().mockResolvedValue(0.01);
      await manager.getFundingRate('BTCUSDT', read);

      manager.clearAll();
      await manager.getFundingRate('BTCUSDT', read);

      expect(read).toHaveBeenCalledTimes(2);
    });
  });

  describe('getMetrics', () => {
    it('should return a copy of metrics', () => {
      const metrics1 = manager.getMetrics();
      const metrics2 = manager.getMetrics();
      expect(metrics1).toEqual(metrics2);
      expect(metrics1).not.toBe(metrics2);
    });

    it('should have correct initial values', () => {
      const metrics = manager.getMetrics();
      expect(metrics.hits).toBe(0);
      expect(metrics.misses).toBe(0);
      expect(metrics.preloads).toBe(0);
    });
  });
});
