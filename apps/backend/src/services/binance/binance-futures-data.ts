import type {
  FundingRateData,
  OpenInterestData,
  LiquidationData,
} from '@marketmind/trading-core';
import type { FuturesSymbolInfo, FuturesContractType } from '@marketmind/types';
import { WEBSOCKET_CONFIG } from '../../constants';
import { withRetryFetch } from './retry';
import { DataCache } from './binance-futures-data-cache';
import { readCachedList, readList, readOne, withTimeRange } from './binance-futures-read';
import {
  getFundingRate,
  getCurrentFundingRate,
  getOpenInterest,
  getCurrentOpenInterest,
  getLiquidations,
  getLongShortRatio,
  getTopTraderLongShortRatio,
  getTakerBuySellVolume,
  getHistoricalFundingRates,
  type CurrentFundingRate,
  type CurrentOpenInterest,
  type LongShortPeriod,
  type LongShortRatioEntry,
  type TakerBuySellEntry,
} from './binance-futures-sentiment';

const RATE_LIMIT_DELAY = 100;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const fetchWithRetry = async (url: string): Promise<Response> =>
  withRetryFetch(url, {}, { timeoutMs: WEBSOCKET_CONFIG.FETCH_TIMEOUT_MS });

interface RawFuturesSymbol extends Omit<FuturesSymbolInfo, 'contractType' | 'maxLeverage' | 'underlyingSubType'> {
  contractType: string;
  underlyingSubType?: string[];
}

const LEVERAGE_BEFORE_THE_BRACKET_IS_READ = 125;

const readPerpetualSymbols = (body: unknown): FuturesSymbolInfo[] =>
  (body as { symbols: RawFuturesSymbol[] }).symbols
    .filter((s) => s.contractType === 'PERPETUAL' && s.status === 'TRADING')
    .map((s) => ({
      symbol: s.symbol,
      pair: s.pair,
      baseAsset: s.baseAsset,
      quoteAsset: s.quoteAsset,
      contractType: s.contractType as FuturesContractType,
      deliveryDate: s.deliveryDate,
      onboardDate: s.onboardDate,
      status: s.status,
      pricePrecision: s.pricePrecision,
      quantityPrecision: s.quantityPrecision,
      baseAssetPrecision: s.baseAssetPrecision,
      quotePrecision: s.quotePrecision,
      maxLeverage: LEVERAGE_BEFORE_THE_BRACKET_IS_READ,
      maintMarginPercent: s.maintMarginPercent,
      requiredMarginPercent: s.requiredMarginPercent,
      underlyingType: s.underlyingType,
      underlyingSubType: s.underlyingSubType ?? [],
    }));

interface FuturesKline {
  openTime: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closeTime: number;
  quoteVolume: number;
  trades: number;
  takerBuyBaseVolume: number;
  takerBuyQuoteVolume: number;
}

type RawKline = [
  openTime: number, open: string, high: string, low: string, close: string, volume: string,
  closeTime: number, quoteVolume: string, trades: number, takerBuyBaseVolume: string, takerBuyQuoteVolume: string,
];

const readKline = ([openTime, open, high, low, close, volume, closeTime, quoteVolume, trades, takerBuyBase, takerBuyQuote]: RawKline): FuturesKline => ({
  openTime,
  open: parseFloat(open),
  high: parseFloat(high),
  low: parseFloat(low),
  close: parseFloat(close),
  volume: parseFloat(volume),
  closeTime,
  quoteVolume: parseFloat(quoteVolume),
  trades,
  takerBuyBaseVolume: parseFloat(takerBuyBase),
  takerBuyQuoteVolume: parseFloat(takerBuyQuote),
});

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

  async getTakerBuySellVolume(symbol: string, period: LongShortPeriod = '1h'): Promise<TakerBuySellEntry[]> {
    return getTakerBuySellVolume(this.dataCache, fetchWithRetry, symbol, period);
  }

  async getAllCryptoData(symbol: string): Promise<{
    fundingRate: FundingRateData[];
    openInterest: OpenInterestData[];
    liquidations: LiquidationData[];
    longShortRatio: LongShortRatioEntry[];
  }> {
    const [fundingRate, openInterest, liquidations, longShortRatio] = await Promise.all([
      this.getFundingRate(symbol),
      this.getOpenInterest(symbol),
      this.getLiquidations(symbol),
      this.getLongShortRatio(symbol),
    ]);

    await sleep(RATE_LIMIT_DELAY);

    return {
      fundingRate,
      openInterest,
      liquidations,
      longShortRatio,
    };
  }

  clearCache(): void {
    this.dataCache.clearCache();
  }

  setCacheTTL(ttl: number): void {
    this.dataCache.setCacheTTL(ttl);
  }

  getExchangeInfo(): Promise<FuturesSymbolInfo[]> {
    return readCachedList({
      cache: this.dataCache,
      fetchWithRetry,
      cacheKey: 'exchangeInfo',
      path: '/fapi/v1/exchangeInfo',
      read: readPerpetualSymbols,
      subject: 'futures exchange info',
    });
  }

  async getHistoricalFundingRates(
    symbol: string,
    startTime?: number,
    endTime?: number,
    limit = 1000
  ): Promise<FundingRateData[]> {
    return getHistoricalFundingRates(this.dataCache, fetchWithRetry, symbol, startTime, endTime, limit);
  }

  async getFuturesKlines(
    symbol: string,
    interval: string,
    startTime?: number,
    endTime?: number,
    limit = 1000
  ): Promise<FuturesKline[]> {
    const klines = await readList({
      fetchWithRetry,
      path: withTimeRange(`/fapi/v1/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`, startTime, endTime),
      read: (body) => (body as RawKline[]).map(readKline),
      subject: 'futures klines',
      context: { symbol, interval },
    });
    return klines ?? [];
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

