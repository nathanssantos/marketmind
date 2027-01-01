import type { MarketType } from '@marketmind/types';
import { and, desc, gte } from 'drizzle-orm';
import { TIME_MS } from '../../constants';
import { db } from '../../db';
import { klines } from '../../db/schema';
import { logger } from '../../logging/logger';
import { serializeError } from '../../utils/errors';
import { withRetryFetch } from '../binance/retry';
import { isCustomSymbol } from '../custom-symbols/custom-symbol-registry';
import { BINANCE_KLINES_URL, readBinanceKlines } from './binance-klines';
import { inSeries } from './stored-klines';

export interface DailyCandle {
  symbol: string;
  openTime: number;
  open: number;
  close: number;
}

interface CacheEntry {
  candle: DailyCandle;
  fetchedAt: number;
}

const FETCH_TTL_MS = TIME_MS.MINUTE;

const cacheByMarket: Record<MarketType, Map<string, CacheEntry>> = { SPOT: new Map(), FUTURES: new Map() };

const currentDailyOpenTime = (now: number = Date.now()): number =>
  Math.floor(now / TIME_MS.DAY) * TIME_MS.DAY;

const fetchCustomSymbolDailyCandle = async (symbol: string): Promise<DailyCandle | null> => {
  const newestFirst = await db.query.klines.findMany({
    where: and(...inSeries({ symbol, interval: '1h', marketType: 'SPOT' }), gte(klines.openTime, new Date(currentDailyOpenTime()))),
    orderBy: [desc(klines.openTime)],
  });
  const latest = newestFirst[0];
  const earliest = newestFirst.at(-1);
  if (!latest || !earliest) return null;
  return { symbol, openTime: earliest.openTime.getTime(), open: parseFloat(earliest.open), close: parseFloat(latest.close) };
};

const fetchBinanceDailyCandle = async (symbol: string, marketType: MarketType): Promise<DailyCandle | null> => {
  try {
    const response = await withRetryFetch(`${BINANCE_KLINES_URL[marketType]}?symbol=${symbol}&interval=1d&limit=1`);
    if (!response.ok) {
      logger.warn({ symbol, marketType, status: response.status }, 'Failed to fetch daily candle');
      return null;
    }
    const [kline] = await readBinanceKlines(response);
    return kline ? { symbol, openTime: kline.openTime, open: parseFloat(kline.open), close: parseFloat(kline.close) } : null;
  } catch (error) {
    logger.error({ error: serializeError(error), symbol, marketType }, 'Error fetching daily candle');
    return null;
  }
};

export const getDailyCandles = async (symbols: string[], marketType: MarketType): Promise<Map<string, DailyCandle>> => {
  const cache = cacheByMarket[marketType];
  const now = Date.now();
  const todayOpen = currentDailyOpenTime(now);
  const cachedCandleOf = (symbol: string): DailyCandle | null => {
    const cached = cache.get(symbol);
    const isFresh = cached?.candle.openTime === todayOpen && now - cached.fetchedAt < FETCH_TTL_MS;
    return isFresh ? cached.candle : null;
  };

  const candles = await Promise.all(symbols.map(async (symbol) => {
    const cached = cachedCandleOf(symbol);
    if (cached) return cached;
    const fetched = await (isCustomSymbol(symbol) ? fetchCustomSymbolDailyCandle(symbol) : fetchBinanceDailyCandle(symbol, marketType));
    if (fetched) cache.set(symbol, { candle: fetched, fetchedAt: now });
    return fetched;
  }));

  return new Map(candles.filter((candle) => candle !== null).map((candle) => [candle.symbol, candle]));
};
