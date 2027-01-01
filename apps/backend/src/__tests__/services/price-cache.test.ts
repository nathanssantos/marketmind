import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { getMarkPrice, getSymbolPriceTicker } = vi.hoisted(() => ({ getMarkPrice: vi.fn(), getSymbolPriceTicker: vi.fn() }));

vi.mock('../../services/binance/binance-client', () => ({
  createBinanceClientForPrices: () => ({ getSymbolPriceTicker }),
  createBinanceFuturesClientForPrices: () => ({ getMarkPrice }),
}));

vi.mock('../../services/binance/binance-api-cache', () => ({ guardBinanceCall: <T>(call: () => Promise<T>) => call() }));

import { priceCache } from '../../services/market-data/price-cache';

const NOW = Date.UTC(2026, 11, 31, 12);
const MAX_AGE_MS = 3_000;
const BTC_FUTURES = { symbol: 'BTCUSDT', marketType: 'FUTURES' } as const;
const BTC_SPOT = { symbol: 'BTCUSDT', marketType: 'SPOT' } as const;
const ETH_FUTURES = { symbol: 'ETHUSDT', marketType: 'FUTURES' } as const;

describe('price cache', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    getMarkPrice.mockReset();
    getSymbolPriceTicker.mockReset();
    priceCache.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the price of each market apart', () => {
    priceCache.updateFromWebSocket('BTCUSDT', 'FUTURES', 100);
    priceCache.updateFromWebSocket('BTCUSDT', 'SPOT', 99);

    expect(priceCache.getPrice('BTCUSDT', 'FUTURES')).toBe(100);
    expect(priceCache.getPrice('BTCUSDT', 'SPOT')).toBe(99);
  });

  it('forgets a price older than its maximum age', () => {
    priceCache.updateFromWebSocket('BTCUSDT', 'FUTURES', 100);

    vi.setSystemTime(NOW + MAX_AGE_MS);
    expect(priceCache.getPrice('BTCUSDT', 'FUTURES')).toBe(100);

    vi.setSystemTime(NOW + MAX_AGE_MS + 1);
    expect(priceCache.getPrice('BTCUSDT', 'FUTURES')).toBeNull();
  });

  it('asks the exchange once and answers from memory while the price is fresh', async () => {
    getMarkPrice.mockResolvedValue({ markPrice: '101.5' });

    expect(await priceCache.fetchPrice('BTCUSDT', 'FUTURES')).toBe(101.5);
    expect(await priceCache.fetchPrice('BTCUSDT', 'FUTURES')).toBe(101.5);

    expect(getMarkPrice).toHaveBeenCalledTimes(1);
  });

  it('reads the spot price from the spot ticker', async () => {
    getSymbolPriceTicker.mockResolvedValue({ symbol: 'BTCUSDT', price: '99.5' });

    expect(await priceCache.fetchPrice('BTCUSDT', 'SPOT')).toBe(99.5);
    expect(getMarkPrice).not.toHaveBeenCalled();
  });

  it.each(['0', '-1', 'not a number'])('answers no price, and stores none, when the exchange sends %s', async (markPrice) => {
    getMarkPrice.mockResolvedValue({ markPrice });

    expect(await priceCache.fetchPrice('BTCUSDT', 'FUTURES')).toBeNull();
    expect(priceCache.getPrice('BTCUSDT', 'FUTURES')).toBeNull();
  });

  it('answers no price when the exchange refuses', async () => {
    getMarkPrice.mockRejectedValue(new Error('refused'));

    expect(await priceCache.fetchPrice('BTCUSDT', 'FUTURES')).toBeNull();
  });

  it('fetches a whole market once for the prices it lacks', async () => {
    priceCache.updateFromWebSocket('BTCUSDT', 'FUTURES', 100);
    getMarkPrice.mockResolvedValue([
      { symbol: 'BTCUSDT', markPrice: '777' },
      { symbol: 'ETHUSDT', markPrice: '10' },
    ]);
    getSymbolPriceTicker.mockResolvedValue([{ symbol: 'BTCUSDT', price: '99' }]);

    const prices = await priceCache.batchFetch([BTC_FUTURES, ETH_FUTURES, BTC_SPOT]);

    expect(Object.fromEntries(prices)).toEqual({ 'BTCUSDT-FUTURES': 100, 'ETHUSDT-FUTURES': 10, 'BTCUSDT-SPOT': 99 });
    expect(getMarkPrice).toHaveBeenCalledTimes(1);
    expect(getMarkPrice).toHaveBeenCalledWith();
  });

  it('asks for each price on its own when the whole market is refused', async () => {
    getMarkPrice.mockRejectedValueOnce(new Error('refused')).mockResolvedValue({ markPrice: '10' });

    const prices = await priceCache.batchFetch([ETH_FUTURES]);

    expect(prices.get('ETHUSDT-FUTURES')).toBe(10);
    expect(getMarkPrice).toHaveBeenLastCalledWith({ symbol: 'ETHUSDT' });
  });
});
