import { getNextOpenTime, type Interval, type Kline, type MarketType, type TimeInterval } from '@marketmind/types';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../db';
import { klines } from '../db/schema';
import { serializeError } from '../utils/errors';
import { mapDbKlinesReversed } from '../utils/kline-mapper';
import type { CandleSeriesKey } from './candle-series-key';
import { fetchFuturesKlinesFromAPI, fetchHistoricalKlinesFromAPI } from './binance-historical';
import { getCustomSymbolService } from './custom-symbol-service';
import { logger } from './logger';

const fetchKlinesOf: Record<MarketType, typeof fetchFuturesKlinesFromAPI> = {
  FUTURES: fetchFuturesKlinesFromAPI,
  SPOT: fetchHistoricalKlinesFromAPI,
};

const FORMING_CANDLES = 1;

export const readNewestStoredCandles = async ({ symbol, interval, marketType }: CandleSeriesKey, limit: number): Promise<Kline[]> =>
  mapDbKlinesReversed(
    await db.query.klines.findMany({
      where: and(eq(klines.symbol, symbol), eq(klines.interval, interval as Interval), eq(klines.marketType, marketType)),
      orderBy: [desc(klines.openTime)],
      limit,
    }),
  );

export const fetchCandlesBetween = async (
  { symbol, interval, marketType }: CandleSeriesKey,
  { from, to }: { from: number; to: number },
): Promise<Kline[]> => {
  if (getCustomSymbolService()?.isCustomSymbolSync(symbol)) return [];
  return fetchKlinesOf[marketType](symbol, interval as Interval, new Date(from), new Date(to));
};

export const readClosedCandles = async (
  series: CandleSeriesKey,
  { limit, lastOpenTime }: { limit: number; lastOpenTime: number },
): Promise<Kline[]> => {
  const stored = (await readNewestStoredCandles(series, limit + FORMING_CANDLES)).filter(({ openTime }) => openTime <= lastOpenTime);
  const newest = stored.at(-1);
  if (!newest || newest.openTime >= lastOpenTime) return stored;

  const from = getNextOpenTime(newest.openTime, series.interval as TimeInterval);
  try {
    const missing = await fetchCandlesBetween(series, { from, to: getNextOpenTime(lastOpenTime, series.interval as TimeInterval) });
    return [...stored, ...missing.filter(({ openTime }) => openTime >= from && openTime <= lastOpenTime)];
  } catch (error) {
    logger.warn({ ...series, error: serializeError(error) }, 'Could not fetch the candles missing at the end of the series');
    return stored;
  }
};
