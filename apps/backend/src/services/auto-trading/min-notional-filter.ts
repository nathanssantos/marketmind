import { calculateMaxPositionValue, calculateMinRequiredForSymbol, getDefaultMinNotional } from '@marketmind/risk';
import type { MarketType } from '@marketmind/types';
import { TIME_MS } from '../../constants';
import { withRetryFetch } from '../binance/retry';
import { logger } from '../../logging/logger';

const FUTURES_BASE_URL = 'https://fapi.binance.com';
const SPOT_BASE_URL = 'https://api.binance.com';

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

export class MinNotionalFilterService {
  private futuresFiltersCache: CacheEntry<Map<string, SymbolFilters>> | null = null;
  private spotFiltersCache: CacheEntry<Map<string, SymbolFilters>> | null = null;
  private futuresPriceCache: PriceCache | null = null;
  private spotPriceCache: PriceCache | null = null;
  private cacheTTL = TIME_MS.HOUR;
  private priceCacheTTL = TIME_MS.MINUTE * 5;

  async getSymbolFilters(marketType: MarketType): Promise<Map<string, SymbolFilters>> {
    if (marketType === 'FUTURES') {
      return this.getFuturesFilters();
    }
    return this.getSpotFilters();
  }

  private async getFuturesFilters(): Promise<Map<string, SymbolFilters>> {
    if (this.futuresFiltersCache && Date.now() - this.futuresFiltersCache.timestamp < this.cacheTTL) {
      return this.futuresFiltersCache.data;
    }

    try {
      const response = await withRetryFetch(`${FUTURES_BASE_URL}/fapi/v1/exchangeInfo`);
      if (!response.ok) {
        logger.warn({ status: response.status }, '[MinNotionalFilter] Failed to fetch futures exchange info');
        return this.futuresFiltersCache?.data ?? new Map();
      }

      const data = await response.json();
      const filtersMap = new Map<string, SymbolFilters>();

      for (const symbol of data.symbols) {
        if (symbol.contractType !== 'PERPETUAL' || symbol.status !== 'TRADING') continue;

        let minNotional = 5;
        let minQty = 0;
        let stepSize = 0;
        let tickSize = 0;

        for (const filter of symbol.filters) {
          if (filter.filterType === 'MIN_NOTIONAL') {
            minNotional = parseFloat(filter.notional ?? filter.minNotional ?? '5');
          } else if (filter.filterType === 'LOT_SIZE') {
            minQty = parseFloat(filter.minQty ?? '0');
            stepSize = parseFloat(filter.stepSize ?? '0');
          } else if (filter.filterType === 'PRICE_FILTER') {
            tickSize = parseFloat(filter.tickSize ?? '0');
          }
        }

        filtersMap.set(symbol.symbol, { minNotional, minQty, stepSize, tickSize });
      }

      this.futuresFiltersCache = { data: filtersMap, timestamp: Date.now() };
      return filtersMap;
    } catch (error) {
      logger.error({ error }, '[MinNotionalFilter] Error fetching futures exchange info');
      return this.futuresFiltersCache?.data ?? new Map();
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
        return this.spotFiltersCache?.data ?? new Map();
      }

      const data = await response.json();
      const filtersMap = new Map<string, SymbolFilters>();

      for (const symbol of data.symbols) {
        if (symbol.status !== 'TRADING') continue;
        if (!symbol.symbol.endsWith('USDT') && !symbol.symbol.endsWith('BUSD')) continue;

        let minNotional = 10;
        let minQty = 0;
        let stepSize = 0;
        let tickSize = 0;

        for (const filter of symbol.filters) {
          if (filter.filterType === 'NOTIONAL' || filter.filterType === 'MIN_NOTIONAL') {
            minNotional = parseFloat(filter.minNotional ?? '10');
          } else if (filter.filterType === 'LOT_SIZE') {
            minQty = parseFloat(filter.minQty ?? '0');
            stepSize = parseFloat(filter.stepSize ?? '0');
          } else if (filter.filterType === 'PRICE_FILTER') {
            tickSize = parseFloat(filter.tickSize ?? '0');
          }
        }

        filtersMap.set(symbol.symbol, { minNotional, minQty, stepSize, tickSize });
      }

      this.spotFiltersCache = { data: filtersMap, timestamp: Date.now() };
      logger.info({ symbolCount: filtersMap.size }, '[MinNotionalFilter] Spot exchange info cached');

      return filtersMap;
    } catch (error) {
      logger.error({ error }, '[MinNotionalFilter] Error fetching spot exchange info');
      return this.spotFiltersCache?.data ?? new Map();
    }
  }

  async getSymbolPrices(marketType: MarketType): Promise<Map<string, number>> {
    const cache = marketType === 'FUTURES' ? this.futuresPriceCache : this.spotPriceCache;
    if (cache && Date.now() - cache.timestamp < this.priceCacheTTL) {
      return cache.prices;
    }

    try {
      const baseUrl = marketType === 'FUTURES' ? FUTURES_BASE_URL : SPOT_BASE_URL;
      const endpoint = marketType === 'FUTURES' ? '/fapi/v1/ticker/price' : '/api/v3/ticker/price';
      const response = await withRetryFetch(`${baseUrl}${endpoint}`);

      if (!response.ok) {
        logger.warn({ status: response.status, marketType }, '[MinNotionalFilter] Failed to fetch prices');
        return cache?.prices ?? new Map();
      }

      const data: { symbol: string; price: string }[] = await response.json();
      const pricesMap = new Map<string, number>();

      for (const ticker of data) {
        pricesMap.set(ticker.symbol, parseFloat(ticker.price));
      }

      const newCache: PriceCache = { prices: pricesMap, timestamp: Date.now() };
      if (marketType === 'FUTURES') {
        this.futuresPriceCache = newCache;
      } else {
        this.spotPriceCache = newCache;
      }

      return pricesMap;
    } catch (error) {
      logger.error({ error, marketType }, '[MinNotionalFilter] Error fetching prices');
      return cache?.prices ?? new Map();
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
        reason: `Quantity ${quantity.toFixed(6)} below minQty ${minQty} for ${symbol}. Need at least $${minValueRequired.toFixed(2)} per position.`,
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
          reason: `Quantity ${quantity.toFixed(6)} rounds to ${adjustedQty.toFixed(6)} (stepSize: ${stepSize}), below minQty ${minQty}. Need at least $${minValueRequired.toFixed(2)} per position.`,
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
