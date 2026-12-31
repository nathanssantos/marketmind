import { getNextOpenTime, type Interval, type Kline, type MarketType, type TimeInterval } from '@marketmind/types';
import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db';
import { klines } from '../../db/schema';
import { serializeError } from '../../utils/errors';
import { mapDbKlinesReversed } from '../../utils/kline-mapper';
import type { CandleSeriesKey } from './candle-series-key';
import { fetchFuturesKlinesFromAPI, fetchHistoricalKlinesFromAPI } from '../binance/binance-historical';
import { getCustomSymbolService } from '../custom-symbols/custom-symbol-service';
import { logger } from '../../logging/logger';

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

const indexesAfterHoles = (candles: Kline[], interval: TimeInterval): number[] =>
  candles.flatMap(({ openTime }, index) => (index > 0 && openTime > getNextOpenTime(candles[index - 1]!.openTime, interval) ? [index] : []));

export const readClosedCandles = async (
  series: CandleSeriesKey,
  { limit, lastOpenTime }: { limit: number; lastOpenTime: number },
): Promise<Kline[]> => {
  const stored = (await readNewestStoredCandles(series, limit + FORMING_CANDLES)).filter(({ openTime }) => openTime <= lastOpenTime);
  const interval = series.interval as TimeInterval;
  const afterHoles = indexesAfterHoles(stored, interval);
  const whole = stored.slice(0, afterHoles[0] ?? stored.length);
  const newest = whole.at(-1);
  if (!newest || newest.openTime >= lastOpenTime) return stored;

  const from = getNextOpenTime(newest.openTime, interval);
  try {
    const fetched = await fetchCandlesBetween(series, { from, to: getNextOpenTime(lastOpenTime, interval) });
    const missing = new Map([...stored.slice(whole.length), ...fetched].map((candle) => [candle.openTime, candle]));
    return [...whole, ...[...missing.values()].filter(({ openTime }) => openTime >= from && openTime <= lastOpenTime).sort((a, b) => a.openTime - b.openTime)];
  } catch (error) {
    logger.warn({ ...series, error: serializeError(error) }, 'Could not fetch the candles missing in the series, using the ones after the last hole');
    return stored.slice(afterHoles.at(-1) ?? 0);
  }
};
