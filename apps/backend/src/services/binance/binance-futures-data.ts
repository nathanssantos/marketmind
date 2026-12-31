import type {
  FundingRateData,
  OpenInterestData,
  LiquidationData,
} from '@marketmind/trading-core';
import { WEBSOCKET_CONFIG } from '../../constants';
import { withRetryFetch } from './retry';
import { DataCache } from './binance-futures-data-cache';
import { readCachedList, readOne } from './binance-futures-read';
import {
  getFundingRate,
  getCurrentFundingRate,
  getOpenInterest,
  getCurrentOpenInterest,
  getLiquidations,
  getLongShortRatio,
  getTopTraderLongShortRatio,
  type CurrentFundingRate,
  type CurrentOpenInterest,
  type LongShortPeriod,
  type LongShortRatioEntry,
} from './binance-futures-sentiment';

const fetchWithRetry = async (url: string): Promise<Response> =>
  withRetryFetch(url, {}, { timeoutMs: WEBSOCKET_CONFIG.FETCH_TIMEOUT_MS });

interface MarkPrice {
  symbol: string;
  markPrice: number;
  indexPrice: number;
  lastFundingRate: number;
  nextFundingTime: number;
  time: number;
}

interface RawMarkPrice {
  symbol: string;
  markPrice: string;
  indexPrice: string;
  estimatedSettlePrice?: string;
  lastFundingRate: string;
  nextFundingTime: number;
  interestRate: string;
  time: number;
}

const readMarkPrice = (raw: RawMarkPrice): MarkPrice => ({
  symbol: raw.symbol,
  markPrice: parseFloat(raw.markPrice),
  indexPrice: parseFloat(raw.indexPrice),
  lastFundingRate: parseFloat(raw.lastFundingRate) * 100,
  nextFundingTime: raw.nextFundingTime,
  time: raw.time,
});

export class BinanceFuturesDataService {
  private dataCache = new DataCache();

  async getFundingRate(symbol: string): Promise<FundingRateData[]> {
    return getFundingRate(this.dataCache, fetchWithRetry, symbol);
  }

  async getCurrentFundingRate(symbol: string): Promise<CurrentFundingRate | null> {
    return getCurrentFundingRate(fetchWithRetry, symbol);
  }

  async getOpenInterest(symbol: string): Promise<OpenInterestData[]> {
    return getOpenInterest(this.dataCache, fetchWithRetry, symbol);
  }

  async getCurrentOpenInterest(symbol: string): Promise<CurrentOpenInterest | null> {
    return getCurrentOpenInterest(this.dataCache, fetchWithRetry, symbol);
  }

  async getLiquidations(symbol: string, startTime?: number, endTime?: number): Promise<LiquidationData[]> {
    return getLiquidations(this.dataCache, fetchWithRetry, symbol, startTime, endTime);
  }

  async getLongShortRatio(symbol: string, period: LongShortPeriod = '1h'): Promise<LongShortRatioEntry[]> {
    return getLongShortRatio(this.dataCache, fetchWithRetry, symbol, period);
  }

  async getTopTraderLongShortRatio(symbol: string, period: LongShortPeriod = '1h'): Promise<LongShortRatioEntry[]> {
    return getTopTraderLongShortRatio(this.dataCache, fetchWithRetry, symbol, period);
  }

  clearCache(): void {
    this.dataCache.clearCache();
  }

  async getMarkPrice(symbol: string): Promise<(MarkPrice & { estimatedSettlePrice: number; interestRate: number }) | null> {
    const { binanceMarkPriceStreamService } = await import('./binance-mark-price-stream');
    const cached = binanceMarkPriceStreamService.getCached(symbol);
    if (cached) {
      return {
        symbol: cached.symbol,
        markPrice: cached.markPrice,
        indexPrice: cached.indexPrice,
        estimatedSettlePrice: cached.estimatedSettlePrice,
        lastFundingRate: cached.fundingRate * 100,
        nextFundingTime: cached.nextFundingTime,
        interestRate: 0,
        time: cached.timestamp,
      };
    }

    return readOne({
      fetchWithRetry,
      path: `/fapi/v1/premiumIndex?symbol=${symbol}`,
      read: (body) => {
        const raw = body as RawMarkPrice;
        binanceMarkPriceStreamService.subscribe(symbol);
        return {
          ...readMarkPrice(raw),
          estimatedSettlePrice: parseFloat(raw.estimatedSettlePrice ?? '0'),
          interestRate: parseFloat(raw.interestRate) * 100,
        };
      },
      subject: 'mark price',
      context: { symbol },
    });
  }

  getAllMarkPrices(): Promise<MarkPrice[]> {
    return readCachedList({
      cache: this.dataCache,
      fetchWithRetry,
      cacheKey: 'allMarkPrices',
      path: '/fapi/v1/premiumIndex',
      read: (body) => (body as RawMarkPrice[]).map(readMarkPrice),
      subject: 'all mark prices',
    });
  }
}

let binanceFuturesDataService: BinanceFuturesDataService | null = null;

export const getBinanceFuturesDataService = (): BinanceFuturesDataService => {
  binanceFuturesDataService ??= new BinanceFuturesDataService();
  return binanceFuturesDataService;
};

