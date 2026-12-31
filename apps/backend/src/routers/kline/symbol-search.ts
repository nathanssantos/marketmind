import type { MarketType } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { TIME_MS } from '../../constants';
import { db } from '../../db';
import { customSymbols } from '../../db/schema';
import { symbolSearch } from '../../exchange/interactive-brokers/symbol-search';
import { logger } from '../../logging/logger';
import { KeyedCache } from '../../utils/cache';

interface ExchangeSymbol {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  status?: string;
  contractStatus?: string;
}

interface FoundSymbol {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  displayName: string;
  isCustom?: boolean;
  conId?: number;
  secType?: string;
  primaryExchange?: string;
}

const EXCHANGE_INFO_URL: Record<MarketType, string> = {
  SPOT: 'https://api.binance.com/api/v3/exchangeInfo',
  FUTURES: 'https://fapi.binance.com/fapi/v1/exchangeInfo',
};
const MAX_RESULTS = 50;
const SYMBOLS_CACHE_MINUTES = 5;

const symbolsCache = new KeyedCache<FoundSymbol[]>(SYMBOLS_CACHE_MINUTES * TIME_MS.MINUTE);

const readTradingSymbols = async (marketType: MarketType): Promise<FoundSymbol[]> => {
  const cached = symbolsCache.get(marketType);
  if (cached) return cached;

  const response = await fetch(EXCHANGE_INFO_URL[marketType]);
  if (!response.ok) throw new Error(`Failed to fetch exchange info: ${response.status}`);

  const exchangeInfo = await response.json() as { symbols: ExchangeSymbol[] };
  const symbols = exchangeInfo.symbols
    .filter(({ status, contractStatus }) => status === 'TRADING' || contractStatus === 'TRADING')
    .map(({ symbol, baseAsset, quoteAsset }) => ({ symbol, baseAsset, quoteAsset, displayName: `${baseAsset}/${quoteAsset}` }));

  symbolsCache.set(marketType, symbols);
  logger.info({ marketType, count: symbols.length }, 'Cached exchange symbols');
  return symbols;
};

const findCustomSymbols = async (query: string): Promise<FoundSymbol[]> => {
  const active = await db.query.customSymbols.findMany({ where: eq(customSymbols.isActive, true) });
  return active
    .filter(({ symbol, name }) => symbol.includes(query) || name.toUpperCase().includes(query))
    .map(({ symbol, name }) => ({ symbol, baseAsset: symbol, quoteAsset: 'INDEX', displayName: name, isCustom: true }));
};

export const searchCryptoSymbols = async (text: string, marketType: MarketType): Promise<FoundSymbol[]> => {
  const query = text.toUpperCase();
  const tradingSymbols = await readTradingSymbols(marketType);
  const matches = tradingSymbols.filter(({ symbol, baseAsset, quoteAsset }) =>
    [symbol, baseAsset, quoteAsset].some((name) => name.includes(query)));
  return [...await findCustomSymbols(query), ...matches.slice(0, MAX_RESULTS)];
};

export const searchStocks = async (query: string): Promise<FoundSymbol[]> => {
  try {
    const stocks = await symbolSearch.searchStocks(query, MAX_RESULTS);
    return stocks.map(({ symbol, currency, description, conId, secType, primaryExchange }) => ({
      symbol,
      baseAsset: symbol,
      quoteAsset: currency,
      displayName: description ?? symbol,
      conId,
      secType,
      primaryExchange,
    }));
  } catch (error) {
    logger.warn({ query, error }, 'IB symbol search failed, returning empty results');
    return [];
  }
};
