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
      let price: number;
      if (marketType === 'FUTURES') {
        const client = createBinanceFuturesClientForPrices();
        const ticker = await guardBinanceCall(() => client.getMarkPrice({ symbol }));
        price = parseFloat(String(ticker.markPrice));
      } else {
        const client = createBinanceClientForPrices();
        const ticker = await guardBinanceCall(() => client.getSymbolPriceTicker({ symbol }));
        price = parseFloat(String(Array.isArray(ticker) ? ticker[0]?.price : ticker.price));
      }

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
    const result = new Map<string, number>();
    const toFetch: SymbolKey[] = [];

    for (const s of symbols) {
      const cached = this.getPrice(s.symbol, s.marketType);
      if (cached !== null) {
        result.set(this.getCacheKey(s.symbol, s.marketType), cached);
      } else {
        toFetch.push(s);
      }
    }

    if (toFetch.length === 0) return result;

    const spotSymbols = toFetch.filter(s => s.marketType === 'SPOT').map(s => s.symbol);
    const futuresSymbols = toFetch.filter(s => s.marketType === 'FUTURES').map(s => s.symbol);

    const fetchPromises: Promise<void>[] = [];

    if (spotSymbols.length > 0) {
      fetchPromises.push(
        (async () => {
          this.metrics.apiFetches++;
          try {
            const client = createBinanceClientForPrices();
            const tickers = await guardBinanceCall(() => client.getSymbolPriceTicker());
            const pricesMap = new Map(
              (Array.isArray(tickers) ? tickers : [tickers]).map(t => [t.symbol, parseFloat(String(t.price))])
            );
            for (const symbol of spotSymbols) {
              const price = pricesMap.get(symbol);
              if (price && price > 0) {
                this.updateFromWebSocket(symbol, 'SPOT', price);
                result.set(this.getCacheKey(symbol, 'SPOT'), price);
              }
            }
          } catch {
            for (const symbol of spotSymbols) {
              const price = await this.fetchPrice(symbol, 'SPOT');
              if (price !== null) {
                result.set(this.getCacheKey(symbol, 'SPOT'), price);
              }
            }
          }
        })()
      );
    }

    if (futuresSymbols.length > 0) {
      fetchPromises.push(
        (async () => {
          this.metrics.apiFetches++;
          try {
            const client = createBinanceFuturesClientForPrices();
            const markPrices = await guardBinanceCall(() => client.getMarkPrice());
            const priceMap = new Map(
              (Array.isArray(markPrices) ? markPrices : [markPrices]).map(p => [p.symbol, parseFloat(String(p.markPrice))])
            );
            for (const symbol of futuresSymbols) {
              const price = priceMap.get(symbol);
              if (price && price > 0) {
                this.updateFromWebSocket(symbol, 'FUTURES', price);
                result.set(this.getCacheKey(symbol, 'FUTURES'), price);
              }
            }
          } catch {
            for (const symbol of futuresSymbols) {
              const price = await this.fetchPrice(symbol, 'FUTURES');
              if (price !== null) {
                result.set(this.getCacheKey(symbol, 'FUTURES'), price);
              }
            }
          }
        })()
      );
    }

    await Promise.all(fetchPromises);
    return result;
  }

  prewarm(symbols: SymbolKey[]): Promise<Map<string, number>> {
    return this.batchFetch(symbols);
  }

  clear(): void {
    this.prices.clear();
  }

  resetMetrics(): void {
    this.metrics = { hits: 0, misses: 0, apiFetches: 0, websocketUpdates: 0 };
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
