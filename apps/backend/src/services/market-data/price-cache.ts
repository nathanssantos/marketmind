import type { MarketType } from '@marketmind/types';
import { createBinanceClientForPrices, createBinanceFuturesClientForPrices } from '../binance/binance-client';
import { guardBinanceCall } from '../binance/binance-api-cache';

interface PriceCacheEntry {
  price: number;
  timestamp: number;
}

interface SymbolKey {
  symbol: string;
  marketType: MarketType;
}

const DEFAULT_MAX_AGE_MS = 3000;

interface PriceCacheMetrics {
  hits: number;
  misses: number;
  apiFetches: number;
  websocketUpdates: number;
}

const asList = <T>(value: T | T[]): T[] => (Array.isArray(value) ? value : [value]);

const fetchSymbolPrice = async (symbol: string, marketType: MarketType): Promise<number> => {
  if (marketType === 'FUTURES') {
    const markPrice = await guardBinanceCall(() => createBinanceFuturesClientForPrices().getMarkPrice({ symbol }));
    return parseFloat(String(markPrice.markPrice));
  }
  const tickers = await guardBinanceCall(() => createBinanceClientForPrices().getSymbolPriceTicker({ symbol }));
  return parseFloat(String(asList(tickers)[0]?.price));
};

const fetchAllPrices = async (marketType: MarketType): Promise<Map<string, number>> => {
  if (marketType === 'FUTURES') {
    const markPrices = await guardBinanceCall(() => createBinanceFuturesClientForPrices().getMarkPrice());
    return new Map(asList(markPrices).map(({ symbol, markPrice }) => [symbol, parseFloat(String(markPrice))]));
  }
  const tickers = await guardBinanceCall(() => createBinanceClientForPrices().getSymbolPriceTicker());
  return new Map(asList(tickers).map(({ symbol, price }) => [symbol, parseFloat(String(price))]));
};

class InMemoryPriceCache {
  private prices = new Map<string, PriceCacheEntry>();
  private readonly maxAgeMs: number;
  private metrics: PriceCacheMetrics = { hits: 0, misses: 0, apiFetches: 0, websocketUpdates: 0 };

  constructor(maxAgeMs: number = DEFAULT_MAX_AGE_MS) {
    this.maxAgeMs = maxAgeMs;
  }

  private getCacheKey(symbol: string, marketType: MarketType): string {
    return `${symbol}-${marketType}`;
  }

  updateFromWebSocket(symbol: string, marketType: MarketType, price: number): void {
    const key = this.getCacheKey(symbol, marketType);
    this.prices.set(key, { price, timestamp: Date.now() });
    this.metrics.websocketUpdates++;
  }

  getPrice(symbol: string, marketType: MarketType): number | null {
    const key = this.getCacheKey(symbol, marketType);
    const entry = this.prices.get(key);
    if (!entry || Date.now() - entry.timestamp > this.maxAgeMs) {
      this.metrics.misses++;
      return null;
    }
    this.metrics.hits++;
    return entry.price;
  }

  async fetchPrice(symbol: string, marketType: MarketType): Promise<number | null> {
    const cached = this.getPrice(symbol, marketType);
    if (cached !== null) return cached;

    this.metrics.apiFetches++;
    try {
      const price = await fetchSymbolPrice(symbol, marketType);
      if (price > 0) {
        this.updateFromWebSocket(symbol, marketType, price);
        return price;
      }
      return null;
    } catch {
      return null;
    }
  }

  async batchFetch(symbols: SymbolKey[]): Promise<Map<string, number>> {
    const prices = new Map<string, number>();
    const missing: SymbolKey[] = [];

    for (const key of symbols) {
      const cached = this.getPrice(key.symbol, key.marketType);
      if (cached === null) missing.push(key);
      else prices.set(this.getCacheKey(key.symbol, key.marketType), cached);
    }

    await Promise.all((['SPOT', 'FUTURES'] as const).map(async (marketType) => {
      const missingSymbols = missing.filter((key) => key.marketType === marketType).map(({ symbol }) => symbol);
      if (missingSymbols.length === 0) return;
      for (const [symbol, price] of await this.fetchMarketPrices(missingSymbols, marketType)) {
        prices.set(this.getCacheKey(symbol, marketType), price);
      }
    }));
    return prices;
  }

  private async fetchMarketPrices(symbols: string[], marketType: MarketType): Promise<Map<string, number>> {
    this.metrics.apiFetches++;
    const prices = new Map<string, number>();
    try {
      const marketPrices = await fetchAllPrices(marketType);
      for (const symbol of symbols) {
        const price = marketPrices.get(symbol);
        if (!price || price <= 0) continue;
        this.updateFromWebSocket(symbol, marketType, price);
        prices.set(symbol, price);
      }
    } catch {
      for (const symbol of symbols) {
        const price = await this.fetchPrice(symbol, marketType);
        if (price !== null) prices.set(symbol, price);
      }
    }
    return prices;
  }

  clear(): void {
    this.prices.clear();
  }

  getStats(): {
    size: number;
    oldestEntry: number | null;
    metrics: PriceCacheMetrics & { hitRate: number };
  } {
    let oldest: number | null = null;
    for (const entry of this.prices.values()) {
      if (oldest === null || entry.timestamp < oldest) {
        oldest = entry.timestamp;
      }
    }
    const total = this.metrics.hits + this.metrics.misses;
    return {
      size: this.prices.size,
      oldestEntry: oldest,
      metrics: {
        ...this.metrics,
        hitRate: total > 0 ? this.metrics.hits / total : 0,
      },
    };
  }
}

export const priceCache = new InMemoryPriceCache();
