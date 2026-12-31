import type {
  Interval,
  Kline,
  MarketType,
  ScreenerConfig,
  ScreenerFilterCondition,
  ScreenerIndicatorId,
  ScreenerResponse,
  ScreenerResultRow,
} from '@marketmind/types';
import { and, eq, sql } from 'drizzle-orm';
import { SCREENER } from '../../constants/screener';
import { db } from '../../db/client';
import { klines as klinesTable } from '../../db/schema';
import { mapDbKlinesReversed } from '../../utils/kline-mapper';
import { get24hrTickerData, type Ticker24hr } from '../binance/binance-exchange-info';
import { smartBackfillKlines } from '../binance/binance-historical';
import {
  evaluatePreviousScreenerIndicator,
  evaluateScreenerIndicators,
  isTickerBasedIndicator,
  type ScreenerExtraData,
} from '../indicator-engine';
import { smartBackfillIBKlines } from '../klines/ib-historical';
import { getMarketCapDataService, type TopCoin } from '../market-data/market-cap-data';
import { computeCompositeScore } from './composite-score';
import { MIN_BTC_KLINES_FOR_CORRELATION } from './constants';
import { comparesWithPreviousValue, evaluateFilters, getLookbackBars, needsPreviousValues } from './filter-evaluator';
import { forEachWithLimit } from './for-each-with-limit';
import { sortResults } from './sort-results';

type ScreenerRequest = Omit<ScreenerConfig, 'interval' | 'marketType'> & Partial<Pick<ScreenerConfig, 'interval' | 'marketType'>>;

interface CacheEntry {
  response: ScreenerResponse;
  timestamp: number;
}

interface MarketData {
  symbols: string[];
  coins: Map<string, TopCoin>;
  tickers: Map<string, Ticker24hr>;
  btcKlines: Kline[];
}

interface KlineSource {
  interval: Interval;
  marketType: MarketType;
  isInteractiveBrokers: boolean;
}

interface Scan {
  filters: ScreenerFilterCondition[];
  indicatorIds: ScreenerIndicatorId[];
  paramsByIndicator: ReturnType<typeof paramsByIndicatorOf>;
  previousCandles: number | null;
}

type IndicatorValues = Record<string, number | null>;

const ROW_INDICATORS: readonly ScreenerIndicatorId[] = ['RSI', 'ADX', 'ATR_PERCENT', 'VOLUME_RATIO'];
const BTC_SYMBOL = 'BTCUSDT';

const TICKER_VALUES: Partial<Record<ScreenerIndicatorId, (ticker?: Ticker24hr, coin?: TopCoin) => number | null>> = {
  PRICE_CHANGE_24H: (ticker) => ticker?.priceChange ?? null,
  PRICE_CHANGE_PERCENT_24H: (ticker) => ticker?.priceChangePercent ?? null,
  VOLUME_24H: (ticker) => ticker?.volume ?? null,
  QUOTE_VOLUME_24H: (ticker) => ticker?.quoteVolume ?? null,
  MARKET_CAP_RANK: (_ticker, coin) => coin?.marketCapRank ?? null,
};

const cacheKeyOf = (config: ScreenerConfig): string =>
  JSON.stringify({
    assetClass: config.assetClass,
    marketType: config.marketType,
    exchange: config.exchange,
    interval: config.interval,
    filters: config.filters,
    sortBy: config.sortBy,
    sortDirection: config.sortDirection,
    limit: config.limit,
    presetId: config.presetId,
  });

const paramsByIndicatorOf = (conditions: ScreenerFilterCondition[]): Partial<Record<string, Record<string, number>>> => {
  const params: Partial<Record<string, Record<string, number>>> = {};
  for (const { indicator, indicatorParams, compareIndicator, compareIndicatorParams } of conditions) {
    if (indicatorParams) params[indicator] = { ...params[indicator], ...indicatorParams };
    if (compareIndicator && compareIndicatorParams) params[compareIndicator] = { ...params[compareIndicator], ...compareIndicatorParams };
  }
  return params;
};

const requiredIndicatorsOf = (conditions: ScreenerFilterCondition[]): ScreenerIndicatorId[] => [
  ...new Set([
    ...conditions.flatMap(({ indicator, compareIndicator }) => (compareIndicator ? [indicator, compareIndicator] : [indicator])),
    ...ROW_INDICATORS,
  ]),
];

const scanOf = (filters: ScreenerFilterCondition[]): Scan => ({
  filters,
  indicatorIds: requiredIndicatorsOf(filters),
  paramsByIndicator: paramsByIndicatorOf(filters),
  previousCandles: needsPreviousValues(filters) ? getLookbackBars(filters) : null,
});

const fetchKlinesFromDb = async (
  symbol: string,
  interval: string,
  marketType: MarketType,
  limit: number,
): Promise<Kline[]> => {
  const dbKlines = await db
    .select()
    .from(klinesTable)
    .where(
      and(
        eq(klinesTable.symbol, symbol),
        eq(klinesTable.interval, interval),
        eq(klinesTable.marketType, marketType),
      ),
    )
    .orderBy(sql`${klinesTable.openTime} DESC`)
    .limit(limit);

  return mapDbKlinesReversed(dbKlines);
};

const isRuledOutByTicker = ({ operator, value: threshold, valueMax }: ScreenerFilterCondition, value: number | null): boolean => {
  if (value === null) return true;
  if (threshold === undefined) return false;
  if (operator === 'ABOVE') return value <= threshold;
  if (operator === 'BELOW') return value >= threshold;
  return operator === 'BETWEEN' && valueMax !== undefined && (value < threshold || value > valueMax);
};

const symbolsAllowedByTicker = ({ symbols, tickers, coins }: MarketData, filters: ScreenerFilterCondition[]): string[] => {
  const tickerFilters = filters.flatMap((filter) => {
    const valueOf = isTickerBasedIndicator(filter.indicator) ? TICKER_VALUES[filter.indicator] : undefined;
    return valueOf ? [{ filter, valueOf }] : [];
  });
  return symbols.filter((symbol) =>
    tickerFilters.every(({ filter, valueOf }) => !isRuledOutByTicker(filter, valueOf(tickers.get(symbol), coins.get(symbol)))));
};

const previousValuesOf = async (klines: Kline[], { filters, paramsByIndicator, previousCandles }: Scan): Promise<IndicatorValues | undefined> => {
  if (previousCandles === null || klines.length <= previousCandles) return undefined;
  const previousValues: IndicatorValues = {};
  for (const { indicator } of filters.filter(comparesWithPreviousValue)) {
    previousValues[indicator] = await evaluatePreviousScreenerIndicator(indicator, klines, previousCandles, paramsByIndicator[indicator]);
  }
  return previousValues;
};

const lastCloseOf = (klines: Kline[]): number => {
  const last = klines.at(-1);
  return last ? parseFloat(last.close) : 0;
};

const scanSymbol = async (symbol: string, klines: Kline[], market: MarketData, scan: Scan): Promise<ScreenerResultRow | null> => {
  const { filters, indicatorIds, paramsByIndicator } = scan;
  const ticker = market.tickers.get(symbol);
  const coin = market.coins.get(symbol);
  const extra: ScreenerExtraData = { marketCapRank: coin?.marketCapRank ?? null, btcKlines: market.btcKlines, fundingRate: null };

  const indicators = await evaluateScreenerIndicators(indicatorIds, klines, paramsByIndicator, ticker, extra);
  const { passed, matchedCount } = evaluateFilters(filters, indicators, await previousValuesOf(klines, scan));
  if (!passed) return null;

  return {
    symbol,
    displayName: coin?.name ?? symbol.replace('USDT', ''),
    price: ticker?.lastPrice ?? lastCloseOf(klines),
    priceChange24h: ticker?.priceChange ?? 0,
    priceChangePercent24h: ticker?.priceChangePercent ?? 0,
    volume24h: ticker?.volume ?? 0,
    quoteVolume24h: ticker?.quoteVolume ?? 0,
    marketCapRank: coin?.marketCapRank ?? null,
    indicators,
    matchedFilters: matchedCount,
    totalFilters: filters.length,
    compositeScore: computeCompositeScore({ indicators, matchedFilters: matchedCount, totalFilters: filters.length }),
  };
};

const fetchBtcKlines = async (interval: Interval, marketType: MarketType): Promise<Kline[]> => {
  const stored = await fetchKlinesFromDb(BTC_SYMBOL, interval, marketType, SCREENER.MIN_KLINES_REQUIRED);
  if (stored.length >= MIN_BTC_KLINES_FOR_CORRELATION) return stored;
  await smartBackfillKlines(BTC_SYMBOL, interval, SCREENER.MIN_KLINES_REQUIRED, marketType);
  return fetchKlinesFromDb(BTC_SYMBOL, interval, marketType, SCREENER.MIN_KLINES_REQUIRED);
};

const fetchMarketData = async (config: ScreenerConfig, limit: number, { isInteractiveBrokers, interval, marketType }: KlineSource): Promise<MarketData> => {
  if (isInteractiveBrokers) return { symbols: [], coins: new Map(), tickers: new Map(), btcKlines: [] };

  const topCoins = await getMarketCapDataService().getTopCoinsByMarketCap(Math.min(limit * 2, SCREENER.MAX_SYMBOLS_PER_SCAN), marketType);
  const symbols = topCoins.map(({ binanceSymbol }) => binanceSymbol);
  const comparesWithBtc = config.filters.some(({ indicator }) => indicator === 'BTC_CORRELATION');
  const btcKlines = comparesWithBtc ? await fetchBtcKlines(interval, marketType) : [];

  return {
    symbols,
    coins: new Map(topCoins.map((coin) => [coin.binanceSymbol, coin])),
    tickers: symbols.length > 0 ? await get24hrTickerData(symbols, marketType) : new Map<string, Ticker24hr>(),
    btcKlines,
  };
};

const fetchKlinesBySymbol = async (symbols: string[], { interval, marketType, isInteractiveBrokers }: KlineSource): Promise<Map<string, Kline[]>> => {
  const klinesBySymbol = new Map<string, Kline[]>();
  await forEachWithLimit(symbols, SCREENER.KLINE_BATCH_SIZE, async (symbol) => {
    try {
      if (isInteractiveBrokers) await smartBackfillIBKlines(symbol, interval, SCREENER.MIN_KLINES_REQUIRED);
      else await smartBackfillKlines(symbol, interval, SCREENER.MIN_KLINES_REQUIRED, marketType);
      klinesBySymbol.set(symbol, await fetchKlinesFromDb(symbol, interval, marketType, SCREENER.MIN_KLINES_REQUIRED));
    } catch {
      klinesBySymbol.set(symbol, []);
    }
  });
  return klinesBySymbol;
};

export class ScreenerService {
  private cache = new Map<string, CacheEntry>();

  async runScreener(request: ScreenerRequest): Promise<ScreenerResponse> {
    const startTime = Date.now();
    const config: ScreenerConfig = {
      ...request,
      interval: request.interval ?? SCREENER.DEFAULT_INTERVAL,
      marketType: request.marketType ?? 'FUTURES',
    };
    const cacheKey = cacheKeyOf(config);
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < SCREENER.RESULTS_CACHE_TTL_MS) {
      return { ...cached.response, cachedAt: cached.timestamp };
    }

    const limit = Math.min(config.limit ?? SCREENER.DEFAULT_SCAN_LIMIT, SCREENER.MAX_SYMBOLS_PER_SCAN);
    const source: KlineSource = {
      interval: config.interval,
      marketType: config.marketType,
      isInteractiveBrokers: config.exchange === 'INTERACTIVE_BROKERS' || config.assetClass === 'STOCKS',
    };
    const market = await fetchMarketData(config, limit, source);
    const symbols = symbolsAllowedByTicker(market, config.filters);
    const klinesBySymbol = await fetchKlinesBySymbol(symbols, source);

    const scan = scanOf(config.filters);
    const results: ScreenerResultRow[] = [];
    for (const symbol of symbols) {
      const row = await scanSymbol(symbol, klinesBySymbol.get(symbol) ?? [], market, scan);
      if (row) results.push(row);
    }

    const response: ScreenerResponse = {
      results: sortResults(results, config).slice(0, limit),
      totalSymbolsScanned: market.symbols.length,
      totalMatched: results.length,
      executionTimeMs: Date.now() - startTime,
      cachedAt: null,
      config,
    };

    this.cache.set(cacheKey, { response, timestamp: Date.now() });
    return response;
  }
}

let instance: ScreenerService | null = null;

export const getScreenerService = (): ScreenerService => {
  instance ??= new ScreenerService();
  return instance;
};
