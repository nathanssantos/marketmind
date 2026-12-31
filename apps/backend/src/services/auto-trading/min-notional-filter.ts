import { calculateMaxPositionValue, calculateMinRequiredForSymbol, getDefaultMinNotional } from '@marketmind/risk';
import type { MarketType } from '@marketmind/types';
import { TIME_MS } from '../../constants';
import { withRetryFetch } from '../binance/retry';
import { logger } from '../../logging/logger';

const FUTURES_BASE_URL = 'https://fapi.binance.com';
const SPOT_BASE_URL = 'https://api.binance.com';
const PRICE_CACHE_TTL_MS = 300_000;
const QUANTITY_DECIMALS_SHOWN = 6;

export interface SymbolFilters {
  minNotional: number;
  minQty: number;
  stepSize: number;
  tickSize: number;
}

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

export interface OrderBudget {
  walletBalance: number;
  positionSizePercent: number;
}

export interface AffordableSymbolsQuery extends OrderBudget {
  symbols: string[];
  marketType: MarketType;
}

export interface AffordableSymbols {
  eligibleSymbols: string[];
  excludedSymbols: string[];
  orderValue: number;
}

interface PriceCache {
  prices: Map<string, number>;
  timestamp: number;
}

interface ExchangeFilter {
  filterType: string;
  notional?: string;
  minNotional?: string;
  minQty?: string;
  stepSize?: string;
  tickSize?: string;
}

interface ExchangeInfo {
  symbols: {
    symbol: string;
    status: string;
    contractType?: string;
    filters: ExchangeFilter[];
  }[];
}

const readMinNotional = ({ filterType, notional, minNotional }: ExchangeFilter, marketType: MarketType): number | null => {
  const standard = getDefaultMinNotional(marketType).toString();
  if (filterType === 'MIN_NOTIONAL' && marketType === 'FUTURES') return parseFloat(notional ?? minNotional ?? standard);
  if ((filterType === 'NOTIONAL' || filterType === 'MIN_NOTIONAL') && marketType === 'SPOT') return parseFloat(minNotional ?? standard);
  return null;
};

const readFilters = (filters: ExchangeFilter[], marketType: MarketType): SymbolFilters => {
  const read: SymbolFilters = { minNotional: getDefaultMinNotional(marketType), minQty: 0, stepSize: 0, tickSize: 0 };
  for (const filter of filters) {
    read.minNotional = readMinNotional(filter, marketType) ?? read.minNotional;
    if (filter.filterType === 'LOT_SIZE') {
      read.minQty = parseFloat(filter.minQty ?? '0');
      read.stepSize = parseFloat(filter.stepSize ?? '0');
    }
    if (filter.filterType === 'PRICE_FILTER') read.tickSize = parseFloat(filter.tickSize ?? '0');
  }
  return read;
};

export class MinNotionalFilterService {
  private futuresFiltersCache: CacheEntry<Map<string, SymbolFilters>> | null = null;
  private spotFiltersCache: CacheEntry<Map<string, SymbolFilters>> | null = null;
  private futuresPriceCache: PriceCache | null = null;
  private spotPriceCache: PriceCache | null = null;
  private cacheTTL = TIME_MS.HOUR;
  private priceCacheTTL = PRICE_CACHE_TTL_MS;

  async getSymbolFilters(marketType: MarketType): Promise<Map<string, SymbolFilters>> {
    return marketType === 'FUTURES' ? this.getFuturesFilters() : this.getSpotFilters();
  }

  private async getFuturesFilters(): Promise<Map<string, SymbolFilters>> {
    if (this.futuresFiltersCache && Date.now() - this.futuresFiltersCache.timestamp < this.cacheTTL) {
      return this.futuresFiltersCache.data;
    }

    try {
      const response = await withRetryFetch(`${FUTURES_BASE_URL}/fapi/v1/exchangeInfo`);
      if (!response.ok) {
        logger.warn({ status: response.status }, '[MinNotionalFilter] Failed to fetch futures exchange info');
        return this.futuresFiltersCache?.data ?? new Map<string, SymbolFilters>();
      }

      const { symbols } = await response.json() as ExchangeInfo;
      const traded = symbols.filter(({ contractType, status }) => contractType === 'PERPETUAL' && status === 'TRADING');
      const filtersMap = new Map(traded.map(({ symbol, filters }) => [symbol, readFilters(filters, 'FUTURES')]));

      this.futuresFiltersCache = { data: filtersMap, timestamp: Date.now() };
      return filtersMap;
    } catch (error) {
      logger.error({ error }, '[MinNotionalFilter] Error fetching futures exchange info');
      return this.futuresFiltersCache?.data ?? new Map<string, SymbolFilters>();
    }
  }

  private async getSpotFilters(): Promise<Map<string, SymbolFilters>> {
    if (this.spotFiltersCache && Date.now() - this.spotFiltersCache.timestamp < this.cacheTTL) {
      return this.spotFiltersCache.data;
    }

    try {
      const response = await withRetryFetch(`${SPOT_BASE_URL}/api/v3/exchangeInfo`);
      if (!response.ok) {
        logger.warn({ status: response.status }, '[MinNotionalFilter] Failed to fetch spot exchange info');
        return this.spotFiltersCache?.data ?? new Map<string, SymbolFilters>();
      }

      const { symbols } = await response.json() as ExchangeInfo;
      const traded = symbols.filter(({ symbol, status }) => status === 'TRADING' && (symbol.endsWith('USDT') || symbol.endsWith('BUSD')));
      const filtersMap = new Map(traded.map(({ symbol, filters }) => [symbol, readFilters(filters, 'SPOT')]));

      this.spotFiltersCache = { data: filtersMap, timestamp: Date.now() };
      logger.info({ symbolCount: filtersMap.size }, '[MinNotionalFilter] Spot exchange info cached');

      return filtersMap;
    } catch (error) {
      logger.error({ error }, '[MinNotionalFilter] Error fetching spot exchange info');
      return this.spotFiltersCache?.data ?? new Map<string, SymbolFilters>();
    }
  }

  async getSymbolPrices(marketType: MarketType): Promise<Map<string, number>> {
    const cache = marketType === 'FUTURES' ? this.futuresPriceCache : this.spotPriceCache;
    if (cache && Date.now() - cache.timestamp < this.priceCacheTTL) {
      return cache.prices;
    }

    try {
      const url = marketType === 'FUTURES' ? `${FUTURES_BASE_URL}/fapi/v1/ticker/price` : `${SPOT_BASE_URL}/api/v3/ticker/price`;
      const response = await withRetryFetch(url);

      if (!response.ok) {
        logger.warn({ status: response.status, marketType }, '[MinNotionalFilter] Failed to fetch prices');
        return cache?.prices ?? new Map<string, number>();
      }

      const tickers = await response.json() as { symbol: string; price: string }[];
      const newCache: PriceCache = {
        prices: new Map(tickers.map(({ symbol, price }) => [symbol, parseFloat(price)])),
        timestamp: Date.now(),
      };
      if (marketType === 'FUTURES') this.futuresPriceCache = newCache;
      else this.spotPriceCache = newCache;

      return newCache.prices;
    } catch (error) {
      logger.error({ error, marketType }, '[MinNotionalFilter] Error fetching prices');
      return cache?.prices ?? new Map<string, number>();
    }
  }

  getMinNotionalForSymbol(symbol: string, marketType: MarketType): number {
    const cache = marketType === 'FUTURES' ? this.futuresFiltersCache : this.spotFiltersCache;
    return cache?.data.get(symbol)?.minNotional ?? getDefaultMinNotional(marketType);
  }

  getSymbolFilterDetails(symbol: string, marketType: MarketType): SymbolFilters | null {
    const cache = marketType === 'FUTURES' ? this.futuresFiltersCache : this.spotFiltersCache;
    return cache?.data.get(symbol) ?? null;
  }

  async validateQuantityAgainstMinQty(
    symbol: string,
    quantity: number,
    entryPrice: number,
    marketType: MarketType
  ): Promise<{ isValid: boolean; reason?: string; minQty?: number; minValue?: number }> {
    const filters = await this.getSymbolFilters(marketType);
    const symbolFilter = filters.get(symbol);

    if (!symbolFilter) {
      return { isValid: true };
    }

    const { minQty, stepSize, minNotional } = symbolFilter;

    if (minQty > 0 && quantity < minQty) {
      const minValueRequired = minQty * entryPrice;
      return {
        isValid: false,
        reason: `Quantity ${quantity.toFixed(QUANTITY_DECIMALS_SHOWN)} below minQty ${minQty} for ${symbol}. Need at least $${minValueRequired.toFixed(2)} per position.`,
        minQty,
        minValue: minValueRequired,
      };
    }

    if (stepSize > 0) {
      const adjustedQty = Math.floor(quantity / stepSize) * stepSize;
      if (adjustedQty < minQty) {
        const minValueRequired = minQty * entryPrice;
        return {
          isValid: false,
          reason: `Quantity ${quantity.toFixed(QUANTITY_DECIMALS_SHOWN)} rounds to ${adjustedQty.toFixed(QUANTITY_DECIMALS_SHOWN)} (stepSize: ${stepSize}), below minQty ${minQty}. Need at least $${minValueRequired.toFixed(2)} per position.`,
          minQty,
          minValue: minValueRequired,
        };
      }
    }

    const notionalValue = quantity * entryPrice;
    if (notionalValue < minNotional) {
      return {
        isValid: false,
        reason: `Notional value $${notionalValue.toFixed(2)} below minNotional $${minNotional} for ${symbol}.`,
        minQty,
        minValue: minNotional,
      };
    }

    return { isValid: true, minQty, minValue: minNotional };
  }

  clearCache(): void {
    this.futuresFiltersCache = null;
    this.spotFiltersCache = null;
    this.futuresPriceCache = null;
    this.spotPriceCache = null;
  }

  async affordableSymbols({ symbols, walletBalance, positionSizePercent, marketType }: AffordableSymbolsQuery): Promise<AffordableSymbols> {
    const filters = await this.getSymbolFilters(marketType);
    const prices = await this.getSymbolPrices(marketType);
    const orderValue = calculateMaxPositionValue(walletBalance, positionSizePercent);

    const eligibleSymbols: string[] = [];
    const excludedSymbols: string[] = [];

    for (const symbol of symbols) {
      const { minNotional, minQty } = filters.get(symbol) ?? { minNotional: getDefaultMinNotional(marketType), minQty: 0 };
      const minRequired = calculateMinRequiredForSymbol({ minNotional, minQty, price: prices.get(symbol) ?? 0 });
      (minRequired > orderValue ? excludedSymbols : eligibleSymbols).push(symbol);
    }

    logger.trace({ walletBalance, orderValue, symbols: symbols.length, eligible: eligibleSymbols.length }, '[MinNotionalFilter] Capital filter calculated');

    return { eligibleSymbols, excludedSymbols, orderValue };
  }
}

let minNotionalFilterService: MinNotionalFilterService | null = null;

export const getMinNotionalFilterService = (): MinNotionalFilterService => {
  minNotionalFilterService ??= new MinNotionalFilterService();
  return minNotionalFilterService;
};
