import type { MarketType } from '@marketmind/types';
import { withRetryFetch } from './retry';
import { logger } from '../../logging/logger';

const TICKER_URLS: Record<MarketType, string> = {
  SPOT: 'https://api.binance.com/api/v3/ticker/24hr',
  FUTURES: 'https://fapi.binance.com/fapi/v1/ticker/24hr',
};
const EXCHANGE_INFO_URLS: Record<MarketType, string> = {
  SPOT: 'https://api.binance.com/api/v3/exchangeInfo',
  FUTURES: 'https://fapi.binance.com/fapi/v1/exchangeInfo',
};

export interface Ticker24hr {
  symbol: string;
  priceChange: number;
  priceChangePercent: number;
  weightedAvgPrice: number;
  lastPrice: number;
  volume: number;
  quoteVolume: number;
  openPrice: number;
  highPrice: number;
  lowPrice: number;
  count: number;
}

type RawTicker = { symbol: string } & Record<Exclude<keyof Ticker24hr, 'symbol'>, string>;

const readTicker = (raw: RawTicker): Ticker24hr => ({
  symbol: raw.symbol,
  priceChange: parseFloat(raw.priceChange),
  priceChangePercent: parseFloat(raw.priceChangePercent),
  weightedAvgPrice: parseFloat(raw.weightedAvgPrice),
  lastPrice: parseFloat(raw.lastPrice),
  volume: parseFloat(raw.volume),
  quoteVolume: parseFloat(raw.quoteVolume),
  openPrice: parseFloat(raw.openPrice),
  highPrice: parseFloat(raw.highPrice),
  lowPrice: parseFloat(raw.lowPrice),
  count: parseInt(raw.count, 10),
});

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const TICKER_CACHE_TTL = 60_000;

class Ticker24hrCache {
  private cache = new Map<string, CacheEntry<Ticker24hr>>();
  private pendingFetch: Promise<void> | null = null;

  async getForSymbols(symbols: string[], marketType: MarketType): Promise<Map<string, Ticker24hr>> {
    const now = Date.now();
    const result = new Map<string, Ticker24hr>();
    const symbolsToFetch: string[] = [];

    for (const symbol of symbols) {
      const cached = this.cache.get(symbol);
      if (cached && now - cached.timestamp < TICKER_CACHE_TTL) {
        result.set(symbol, cached.data);
      } else {
        symbolsToFetch.push(symbol);
      }
    }

    if (symbolsToFetch.length > 0) {
      await this.fetchTickers(symbolsToFetch, marketType);

      for (const symbol of symbolsToFetch) {
        const cached = this.cache.get(symbol);
        if (cached) {
          result.set(symbol, cached.data);
        }
      }
    }

    return result;
  }

  async getAllTickers(marketType: MarketType): Promise<Map<string, Ticker24hr>> {
    const now = Date.now();

    const oldestEntry = [...this.cache.values()].reduce(
      (oldest, entry) => (entry.timestamp < oldest ? entry.timestamp : oldest),
      now
    );

    if (this.cache.size > 0 && now - oldestEntry < TICKER_CACHE_TTL) {
      return new Map([...this.cache.entries()].map(([k, v]) => [k, v.data]));
    }

    await this.fetchAllTickers(marketType);

    return new Map([...this.cache.entries()].map(([k, v]) => [k, v.data]));
  }

  private async fetchTickers(symbols: string[], marketType: MarketType): Promise<void> {
    if (this.pendingFetch) {
      await this.pendingFetch;
      return;
    }

    this.pendingFetch = this.doFetchTickers(symbols, marketType);
    try {
      await this.pendingFetch;
    } finally {
      this.pendingFetch = null;
    }
  }

  private async doFetchTickers(symbols: string[], marketType: MarketType): Promise<void> {
    try {
      const url = new URL(TICKER_URLS[marketType]);
      url.searchParams.set('symbols', JSON.stringify(symbols));

      const response = await withRetryFetch(url.toString());

      if (!response.ok) {
        logger.warn({ status: response.status }, 'Failed to fetch 24hr tickers');
        return;
      }

      const data = await response.json() as RawTicker | RawTicker[];
      this.store(Array.isArray(data) ? data : [data]);
    } catch (error) {
      logger.error({ error }, 'Error fetching 24hr tickers');
    }
  }

  private async fetchAllTickers(marketType: MarketType): Promise<void> {
    try {
      const response = await withRetryFetch(TICKER_URLS[marketType]);

      if (!response.ok) {
        logger.warn({ status: response.status }, 'Failed to fetch all 24hr tickers');
        return;
      }

      const data = await response.json() as RawTicker[];
      this.store(data.filter((ticker) => ticker.symbol.endsWith('USDT')));
    } catch (error) {
      logger.error({ error }, 'Error fetching all 24hr tickers');
    }
  }

  private store(tickers: RawTicker[]): void {
    const timestamp = Date.now();
    for (const ticker of tickers) this.cache.set(ticker.symbol, { data: readTicker(ticker), timestamp });
  }

  clear(): void {
    this.cache.clear();
  }

  getCacheStats(): { size: number; oldestAge: number | null } {
    if (this.cache.size === 0) return { size: 0, oldestAge: null };

    const now = Date.now();
    const oldest = [...this.cache.values()].reduce(
      (min, entry) => Math.min(min, entry.timestamp),
      now
    );

    return { size: this.cache.size, oldestAge: now - oldest };
  }
}

const ticker24hrCacheSpot = new Ticker24hrCache();
const ticker24hrCacheFutures = new Ticker24hrCache();

const getTicker24hrCache = (marketType: MarketType): Ticker24hrCache =>
  marketType === 'FUTURES' ? ticker24hrCacheFutures : ticker24hrCacheSpot;

export const get24hrTickerData = async (
  symbols: string[],
  marketType: MarketType
): Promise<Map<string, Ticker24hr>> => {
  const cache = getTicker24hrCache(marketType);
  return cache.getForSymbols(symbols, marketType);
};

const EXCLUDED_SYMBOLS = new Set([
  'USDCUSDT',
  'BUSDUSDT',
  'TUSDUSDT',
  'USDPUSDT',
  'FDUSDUSDT',
  'DAIUSDT',
  'EURUSDT',
]);

const TOP_MARKET_CAP_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'BNBUSDT',
  'SOLUSDT',
  'XRPUSDT',
  'DOGEUSDT',
  'ADAUSDT',
  'AVAXUSDT',
  'TRXUSDT',
  'LINKUSDT',
  'DOTUSDT',
  'LTCUSDT',
  'MATICUSDT',
  'SHIBUSDT',
  'ATOMUSDT',
  'UNIUSDT',
  'XLMUSDT',
  'NEARUSDT',
  'AAVEUSDT',
  'APTUSDT',
  'ICPUSDT',
  'ETCUSDT',
  'FILUSDT',
  'STXUSDT',
  'IMXUSDT',
  'INJUSDT',
  'RNDRUSDT',
  'VETUSDT',
  'OPUSDT',
  'ARBUSDT',
  'MKRUSDT',
  'GRTUSDT',
  'THETAUSDT',
  'FTMUSDT',
  'ALGOUSDT',
  'RUNEUSDT',
  'LDOUSDT',
  'TIAUSDT',
  'SEIUSDT',
  'SUIUSDT',
  'PENDLEUSDT',
  'JUPUSDT',
  'WLDUSDT',
  'ONDOUSDT',
  'ENAUSDT',
  'PYTHUSDT',
  'STRKUSDT',
  'JASMYUSDT',
  'BONKUSDT',
  'WIFUSDT',
  'FLOKIUSDT',
  'PEPEUSDT',
  'FETUSDT',
  'AGIXUSDT',
  'OCEANUSDT',
] as const;

const SPARE_CANDIDATES = 5;

const validateSymbolsExist = async (
  symbols: string[],
  marketType: MarketType
): Promise<string[]> => {
  const available = await getAvailableSymbols(marketType);
  const availableSet = new Set(available);
  return symbols.filter((s) => availableSet.has(s));
};

const getTopSymbolsByMarketCap = async (
  marketType: MarketType = 'FUTURES',
  limit = 12
): Promise<string[]> => {
  const candidates = [...TOP_MARKET_CAP_SYMBOLS].slice(0, Math.min(limit + SPARE_CANDIDATES, TOP_MARKET_CAP_SYMBOLS.length));
  const validSymbols = await validateSymbolsExist(candidates, marketType);
  return validSymbols.slice(0, limit);
};

export const getTopSymbolsByVolume = async (
  marketType: MarketType = 'FUTURES',
  limit = 12
): Promise<string[]> => {
  return getTopSymbolsByMarketCap(marketType, limit);
};

const byCodeUnit = (a: string, b: string): number => {
  if (a === b) return 0;
  return a < b ? -1 : 1;
};

export const getAvailableSymbols = async (marketType: MarketType = 'FUTURES'): Promise<string[]> => {
  const response = await withRetryFetch(EXCHANGE_INFO_URLS[marketType], {}, {
    maxRetries: 3,
    initialDelayMs: 1000,
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch exchange info: ${response.statusText}`);
  }

  const { symbols } = await response.json() as { symbols: { symbol: string; status: string }[] };

  return symbols
    .filter((s) => s.status === 'TRADING' && s.symbol.endsWith('USDT') && !EXCLUDED_SYMBOLS.has(s.symbol))
    .map((s) => s.symbol)
    .sort(byCodeUnit);
};
