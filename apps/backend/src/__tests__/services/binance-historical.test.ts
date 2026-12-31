import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  backfillHistoricalKlines,
  fetchHistoricalKlinesFromAPI,
  fetchFuturesKlinesFromAPI,
  smartBackfillKlines,
} from '../../services/binance/binance-historical';

vi.mock('../../logging/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    trace: vi.fn(),
  },
  serializeError: (error: unknown) => error instanceof Error ? error.message : String(error),
}));

vi.mock('../../db', () => ({
  db: {
    select: vi.fn(),
    insert: vi.fn(),
    query: {
      klines: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    },
  },
}));

const mockFetch = vi.fn();
global.fetch = mockFetch;

const { db } = await import('../../db');

describe('BinanceHistorical Service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetch.mockReset();
    vi.mocked(db.select).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          orderBy: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([]),
          }),
        }),
      }),
    } as any);
    vi.mocked(db.insert).mockReturnValue({
      values: vi.fn().mockReturnValue({
        onConflictDoNothing: vi.fn().mockResolvedValue(undefined),
      }),
    } as any);
  });

  describe('backfillHistoricalKlines', () => {
    it('should fetch and insert klines for SPOT market', async () => {
      const mockCandles = [
        [1700000000000, '50000', '50500', '49500', '50200', '1000', 1700003599999, '50000000', 5000, '500', '25000000'],
      ];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockCandles),
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve([]),
      });

      const result = await backfillHistoricalKlines(
        'BTCUSDT',
        '1h',
        new Date(1700000000000),
        new Date(1700003600000),
        'SPOT'
      );

      expect(result).toBe(1);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('api.binance.com'),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });

    it('should fetch and insert klines for FUTURES market', async () => {
      const mockCandles = [
        [1700000000000, '50000', '50500', '49500', '50200', '1000', 1700003599999, '50000000', 5000, '500', '25000000'],
      ];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockCandles),
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve([]),
      });

      const result = await backfillHistoricalKlines(
        'BTCUSDT',
        '1h',
        new Date(1700000000000),
        new Date(1700003600000),
        'FUTURES'
      );

      expect(result).toBe(1);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('fapi.binance.com'),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });

    it('should throw error on API failure', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
      });

      await expect(
        backfillHistoricalKlines('BTCUSDT', '1h', new Date(1700000000000))
      ).rejects.toThrow('Server error: 500 Internal Server Error');
    });

    it('should stop when no more candles are returned', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve([]),
      });

      const result = await backfillHistoricalKlines(
        'BTCUSDT',
        '1h',
        new Date(1700000000000),
        new Date(1700003600000)
      );

      expect(result).toBe(0);
    });
  });

  describe('fetchHistoricalKlinesFromAPI', () => {
    it('should fetch klines and return mapped data', async () => {
      const mockCandles = [
        [1700000000000, '50000', '50500', '49500', '50200', '1000', 1700003599999, '50000000', 5000, '500', '25000000'],
      ];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockCandles),
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve([]),
      });

      const result = await fetchHistoricalKlinesFromAPI(
        'BTCUSDT',
        '1h',
        new Date(1700000000000),
        new Date(1700003600000)
      );

      expect(result).toHaveLength(1);
      expect(result[0]?.openTime).toBe(1700000000000);
      expect(result[0]?.open).toBe('50000');
      expect(result[0]?.close).toBe('50200');
    });

    it('should throw error on API failure', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
      });

      await expect(
        fetchHistoricalKlinesFromAPI('BTCUSDT', '1h', new Date(1700000000000))
      ).rejects.toThrow('Server error: 500 Internal Server Error');
    });
  });

  describe('fetchFuturesKlinesFromAPI', () => {
    it('should fetch futures klines and return mapped data', async () => {
      const mockCandles = [
        [1700000000000, '50000', '50500', '49500', '50200', '1000', 1700003599999, '50000000', 5000, '500', '25000000'],
      ];

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(mockCandles),
      });

      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve([]),
      });

      const result = await fetchFuturesKlinesFromAPI(
        'BTCUSDT',
        '1h',
        new Date(1700000000000),
        new Date(1700003600000)
      );

      expect(result).toHaveLength(1);
      expect(result[0]?.openTime).toBe(1700000000000);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.stringContaining('fapi.binance.com'),
        expect.objectContaining({ signal: expect.any(AbortSignal) })
      );
    });

    it('should throw error on API failure', async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        statusText: 'Internal Server Error',
      });

      await expect(
        fetchFuturesKlinesFromAPI('BTCUSDT', '1h', new Date(1700000000000))
      ).rejects.toThrow('Server error: 500');
    });
  });

  describe('smartBackfillKlines', () => {
    it('should detect gaps and calculate result', async () => {
      vi.mocked(db.select).mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            orderBy: vi.fn().mockResolvedValue([]),
          }),
        }),
      } as any);

      const mockCandles = [
        [1700000000000, '50000', '50500', '49500', '50200', '1000', 1700003599999, '50000000', 5000, '500', '25000000'],
      ];

      mockFetch
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(mockCandles) })
        .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve([]) });

      const result = await smartBackfillKlines('BTCUSDT', '1h', 100);

      expect(result).toHaveProperty('totalInDb');
      expect(result).toHaveProperty('downloaded');
      expect(result).toHaveProperty('gaps');
      expect(result).toHaveProperty('alreadyComplete');
    });
  });
});
