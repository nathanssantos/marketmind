import type {
  FundingRateData,
  OpenInterestData,
  LiquidationData,
} from '@marketmind/trading-core';
import { TIME_MS } from '../../constants';
import type { DataCache } from './binance-futures-data-cache';
import { type FetchFutures, readCachedList, readOne, withTimeRange } from './binance-futures-read';

interface BinanceFundingRateResponse {
  symbol: string;
  fundingTime: number;
  fundingRate: string;
  markPrice: string;
}

interface BinanceLiquidationResponse {
  symbol: string;
  price: string;
  origQty: string;
  executedQty: string;
  averagePrice: string;
  status: string;
  timeInForce: string;
  type: string;
  side: 'BUY' | 'SELL';
  time: number;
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

interface BinanceTakerVolumeResponse {
  buySellRatio: string;
  buyVol: string;
  sellVol: string;
  timestamp: number;
}

const readFundingRates = (body: unknown): FundingRateData[] =>
  (body as BinanceFundingRateResponse[]).map((item) => ({
    timestamp: item.fundingTime,
    rate: parseFloat(item.fundingRate) * 100,
    markPrice: parseFloat(item.markPrice),
  }));

export const getFundingRate = (cache: DataCache, fetchWithRetry: FetchFutures, symbol: string): Promise<FundingRateData[]> =>
  readCachedList({
    cache,
    fetchWithRetry,
    cacheKey: `funding:${symbol}`,
    path: `/fapi/v1/fundingRate?symbol=${symbol}&limit=100`,
    read: readFundingRates,
    subject: 'funding rate',
    context: { symbol },
  });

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

const sumLiquidationsByMinute = (body: unknown): LiquidationData[] => {
  const grouped = new Map<number, { long: number; short: number }>();

  for (const liq of body as BinanceLiquidationResponse[]) {
    const timeKey = Math.floor(liq.time / TIME_MS.MINUTE) * TIME_MS.MINUTE;
    const qty = parseFloat(liq.executedQty) * parseFloat(liq.averagePrice);
    const existing = grouped.get(timeKey) ?? { long: 0, short: 0 };
    if (liq.side === 'SELL') existing.long += qty;
    else existing.short += qty;
    grouped.set(timeKey, existing);
  }

  return Array.from(grouped.entries())
    .map(([timestamp, values]) => ({
      timestamp,
      longLiquidations: values.long,
      shortLiquidations: values.short,
      totalLiquidations: values.long + values.short,
    }))
    .sort((a, b) => a.timestamp - b.timestamp);
};

export const getLiquidations = (
  cache: DataCache,
  fetchWithRetry: FetchFutures,
  symbol: string,
  startTime?: number,
  endTime?: number
): Promise<LiquidationData[]> =>
  readCachedList({
    cache,
    fetchWithRetry,
    cacheKey: `liq:${symbol}:${startTime}:${endTime}`,
    path: withTimeRange(`/fapi/v1/allForceOrders?symbol=${symbol}&limit=100`, startTime, endTime),
    read: sumLiquidationsByMinute,
    subject: 'liquidations',
    context: { symbol },
  });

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

export interface TakerBuySellEntry {
  buySellRatio: number;
  buyVol: number;
  sellVol: number;
  timestamp: number;
}

export const getTakerBuySellVolume = (
  cache: DataCache,
  fetchWithRetry: FetchFutures,
  symbol: string,
  period: LongShortPeriod = '1h'
): Promise<TakerBuySellEntry[]> =>
  readCachedList({
    cache,
    fetchWithRetry,
    cacheKey: `tbsv:${symbol}:${period}`,
    path: `/futures/data/takerlongshortRatio?symbol=${symbol}&period=${period}&limit=100`,
    read: (body) => (body as BinanceTakerVolumeResponse[]).map((item) => ({
      buySellRatio: parseFloat(item.buySellRatio),
      buyVol: parseFloat(item.buyVol),
      sellVol: parseFloat(item.sellVol),
      timestamp: item.timestamp,
    })),
    subject: 'taker buy/sell volume',
    context: { symbol },
  });

export const getHistoricalFundingRates = (
  cache: DataCache,
  fetchWithRetry: FetchFutures,
  symbol: string,
  startTime?: number,
  endTime?: number,
  limit = 1000
): Promise<FundingRateData[]> =>
  readCachedList({
    cache,
    fetchWithRetry,
    cacheKey: `historicalFunding:${symbol}:${startTime}:${endTime}:${limit}`,
    path: withTimeRange(`/fapi/v1/fundingRate?symbol=${symbol}&limit=${limit}`, startTime, endTime),
    read: readFundingRates,
    subject: 'historical funding rates',
    context: { symbol },
  });
