import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../../logging/logger';
import { fetchPriceFromApi, getCurrentPrice, getLastKlinePrice } from '../trailing-stop-price';

const { fetchMock, readCachedPrice, readLastKline, storePrice } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  readCachedPrice: vi.fn(),
  readLastKline: vi.fn(),
  storePrice: vi.fn(() => ({ onConflictDoUpdate: vi.fn().mockResolvedValue(undefined) })),
}));

vi.mock('../../../db', () => ({
  db: {
    query: { priceCache: { findFirst: readCachedPrice }, klines: { findFirst: readLastKline } },
    insert: () => ({ values: storePrice }),
  },
}));

vi.mock('../../../logging/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), trace: vi.fn(), debug: vi.fn() },
}));

const NOW = Date.UTC(2025, 0, 15, 12);
const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const ALL_RETRIES_MS = 10 * SECOND_MS;

const answerWith = (body: object) => ({ ok: true, json: () => Promise.resolve(body) });
const cachedPrice = (price: string, ageMs: number) => ({ price, timestamp: new Date(NOW - ageMs) });
const klineClosedAt = (close: string, ageMs: number) => ({ close, openTime: new Date(NOW - ageMs) });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', fetchMock);
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  storePrice.mockReturnValue({ onConflictDoUpdate: vi.fn().mockResolvedValue(undefined) });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchPriceFromApi', () => {
  it.each([
    ['the mark price of a futures symbol', 'FUTURES', { markPrice: '45000.50' }, 'https://fapi.binance.com/fapi/v1/premiumIndex?symbol=BTCUSDT'],
    ['the ticker price of a spot symbol', 'SPOT', { price: '45000.50' }, 'https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT'],
  ] as const)('reads %s', async (_price, marketType, body, url) => {
    fetchMock.mockResolvedValueOnce(answerWith(body));

    expect(await fetchPriceFromApi('BTCUSDT', marketType)).toBe(45000.5);
    expect(fetchMock).toHaveBeenCalledWith(url, { signal: expect.any(AbortSignal) });
  });

  it.each(['FUTURES', 'SPOT'] as const)('fails when the %s endpoint refuses the request', async (marketType) => {
    fetchMock.mockResolvedValue({ ok: false, status: 500 });

    await expect(fetchPriceFromApi('BTCUSDT', marketType)).rejects.toThrow('HTTP 500');
  });
});

describe('getLastKlinePrice', () => {
  it.each([
    ['the close of a recent candle', klineClosedAt('45123.45', MINUTE_MS), 45123.45],
    ['nothing from a candle older than five minutes', klineClosedAt('45000', 10 * MINUTE_MS), null],
    ['nothing with no candle stored', null, null],
  ])('reads %s', async (_price, stored, price) => {
    readLastKline.mockResolvedValue(stored);

    expect(await getLastKlinePrice('BTCUSDT', 'FUTURES')).toBe(price);
  });

  it('reads nothing when the database fails', async () => {
    readLastKline.mockRejectedValue(new Error('DB error'));

    expect(await getLastKlinePrice('BTCUSDT', 'FUTURES')).toBeNull();
  });
});

describe('getCurrentPrice', () => {
  const priceAfterEveryRetry = async (): Promise<unknown> => {
    const price = getCurrentPrice('BTCUSDT', 'FUTURES').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(ALL_RETRIES_MS);
    return price;
  };

  it.each(['FUTURES', 'SPOT'] as const)('uses the cached %s price while it is under a minute old', async (marketType) => {
    readCachedPrice.mockResolvedValue(cachedPrice('44000', 30 * SECOND_MS));

    expect(await getCurrentPrice('BTCUSDT', marketType)).toBe(44000);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['FUTURES', { markPrice: '45000' }, 'BTCUSDT_FUTURES'],
    ['SPOT', { price: '45000' }, 'BTCUSDT'],
  ] as const)('fetches the %s price when the cache is stale and stores it under its own key', async (marketType, body, symbol) => {
    readCachedPrice.mockResolvedValue(cachedPrice('44000', 2 * MINUTE_MS));
    fetchMock.mockResolvedValueOnce(answerWith(body));

    expect(await getCurrentPrice('BTCUSDT', marketType)).toBe(45000);
    expect(storePrice).toHaveBeenCalledWith({ symbol, price: '45000', timestamp: new Date(NOW) });
  });

  it('tries again a second after a failed request', async () => {
    fetchMock.mockRejectedValueOnce(new Error('Network error')).mockResolvedValueOnce(answerWith({ markPrice: '45000' }));

    const price = getCurrentPrice('BTCUSDT', 'FUTURES');
    await vi.advanceTimersByTimeAsync(SECOND_MS);

    expect(await price).toBe(45000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back to the last candle after three failed requests', async () => {
    fetchMock.mockRejectedValue(new Error('Network error'));
    readLastKline.mockResolvedValue(klineClosedAt('43500', MINUTE_MS));

    expect(await priceAfterEveryRetry()).toBe(43500);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('falls back to the stale cached price when there is no recent candle', async () => {
    readCachedPrice.mockResolvedValue(cachedPrice('42000', 5 * MINUTE_MS));
    fetchMock.mockRejectedValue(new Error('Network error'));

    expect(await priceAfterEveryRetry()).toBe(42000);
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ cachedPrice: '42000' }), expect.stringContaining('stale cached price'));
  });

  it('fails with the network error when nothing has a price', async () => {
    fetchMock.mockRejectedValue(new Error('Network error'));

    expect(await priceAfterEveryRetry()).toEqual(new Error('Network error'));
    expect(logger.error).toHaveBeenCalledWith(expect.objectContaining({ symbol: 'BTCUSDT' }), expect.stringContaining('Failed to fetch current price'));
  });
});
