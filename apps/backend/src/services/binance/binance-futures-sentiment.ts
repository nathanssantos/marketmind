import type { DataCache } from './binance-futures-data-cache';
import { type FetchFutures, readCachedList, readOne } from './binance-futures-read';

export interface OpenInterestData {
  timestamp: number;
  value: number;
  symbol?: string;
}

interface BinanceOpenInterestHistResponse {
  symbol: string;
  sumOpenInterest: string;
  sumOpenInterestValue: string;
  timestamp: number;
}

interface BinanceOpenInterestResponse {
  symbol: string;
  openInterest: string;
  time: number;
}

interface BinancePremiumIndexResponse {
  lastFundingRate: string;
  nextFundingTime: number;
  markPrice: string;
}

interface BinanceLongShortResponse {
  longAccount: string;
  shortAccount: string;
  longShortRatio: string;
  timestamp: number;
}

export interface CurrentFundingRate {
  rate: number;
  nextFundingTime: number;
  markPrice: number;
}

export const getCurrentFundingRate = async (fetchWithRetry: FetchFutures, symbol: string): Promise<CurrentFundingRate | null> => {
  const { binanceMarkPriceStreamService } = await import('./binance-mark-price-stream');
  const cached = binanceMarkPriceStreamService.getCached(symbol);
  if (cached) {
    return {
      rate: cached.fundingRate * 100,
      nextFundingTime: cached.nextFundingTime,
      markPrice: cached.markPrice,
    };
  }

  return readOne({
    fetchWithRetry,
    path: `/fapi/v1/premiumIndex?symbol=${symbol}`,
    read: (body) => {
      const { lastFundingRate, nextFundingTime, markPrice } = body as BinancePremiumIndexResponse;
      binanceMarkPriceStreamService.subscribe(symbol);
      return { rate: parseFloat(lastFundingRate) * 100, nextFundingTime, markPrice: parseFloat(markPrice) };
    },
    subject: 'current funding rate',
    context: { symbol },
  });
};

export const getOpenInterest = (cache: DataCache, fetchWithRetry: FetchFutures, symbol: string): Promise<OpenInterestData[]> =>
  readCachedList({
    cache,
    fetchWithRetry,
    cacheKey: `oi:${symbol}`,
    path: `/futures/data/openInterestHist?symbol=${symbol}&period=5m&limit=100`,
    read: (body) => (body as BinanceOpenInterestHistResponse[]).map((item) => ({
      timestamp: item.timestamp,
      value: parseFloat(item.sumOpenInterest),
    })),
    subject: 'open interest history',
    context: { symbol },
  });

export interface CurrentOpenInterest {
  openInterest: number;
  timestamp: number;
}

export const getCurrentOpenInterest = async (cache: DataCache, fetchWithRetry: FetchFutures, symbol: string): Promise<CurrentOpenInterest | null> => {
  const cacheKey = `oi-current:${symbol}`;
  const cached = cache.getFromCache(cacheKey) as CurrentOpenInterest | null;
  if (cached) return cached;

  const current = await readOne({
    fetchWithRetry,
    path: `/fapi/v1/openInterest?symbol=${symbol}`,
    read: (body) => {
      const { openInterest, time } = body as BinanceOpenInterestResponse;
      return { openInterest: parseFloat(openInterest), timestamp: time };
    },
    subject: 'current open interest',
    context: { symbol },
  });
  if (current) cache.setCache(cacheKey, current);
  return current;
};

export type LongShortPeriod = '5m' | '15m' | '30m' | '1h' | '2h' | '4h' | '6h' | '12h' | '1d';

export interface LongShortRatioEntry {
  longAccount: number;
  shortAccount: number;
  longShortRatio: number;
  timestamp: number;
}

const readLongShortRatios = (body: unknown): LongShortRatioEntry[] =>
  (body as BinanceLongShortResponse[]).map((item) => ({
    longAccount: parseFloat(item.longAccount),
    shortAccount: parseFloat(item.shortAccount),
    longShortRatio: parseFloat(item.longShortRatio),
    timestamp: item.timestamp,
  }));

export const getLongShortRatio = (
  cache: DataCache,
  fetchWithRetry: FetchFutures,
  symbol: string,
  period: LongShortPeriod = '1h'
): Promise<LongShortRatioEntry[]> =>
  readCachedList({
    cache,
    fetchWithRetry,
    cacheKey: `lsr:${symbol}:${period}`,
    path: `/futures/data/globalLongShortAccountRatio?symbol=${symbol}&period=${period}&limit=100`,
    read: readLongShortRatios,
    subject: 'long/short ratio',
    context: { symbol },
  });

export const getTopTraderLongShortRatio = (
  cache: DataCache,
  fetchWithRetry: FetchFutures,
  symbol: string,
  period: LongShortPeriod = '1h'
): Promise<LongShortRatioEntry[]> =>
  readCachedList({
    cache,
    fetchWithRetry,
    cacheKey: `tlsr:${symbol}:${period}`,
    path: `/futures/data/topLongShortAccountRatio?symbol=${symbol}&period=${period}&limit=100`,
    read: readLongShortRatios,
    subject: 'top trader long/short ratio',
    context: { symbol },
  });
