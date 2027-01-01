import type { TimeInterval } from '@marketmind/types';
import { and, asc, eq, gte, type SQL } from 'drizzle-orm';
import { db } from '../../db';
import { klines } from '../../db/schema';
import type { BinanceKline } from './binance-klines';
import type { CandleSeriesKey } from './candle-series-key';

export type StoredKline = typeof klines.$inferSelect;

export const inSeries = ({ symbol, interval, marketType }: CandleSeriesKey): SQL[] => [
  eq(klines.symbol, symbol),
  eq(klines.interval, interval as TimeInterval),
  eq(klines.marketType, marketType),
];

export const readKlinesSince = (series: CandleSeriesKey, from: Date): Promise<StoredKline[]> =>
  db.query.klines.findMany({
    where: and(...inSeries(series), gte(klines.openTime, from)),
    orderBy: [asc(klines.openTime)],
  });

export const replaceStoredKline = async (series: CandleSeriesKey, openTime: Date, replacement: BinanceKline): Promise<void> => {
  const { open, high, low, close, volume, quoteVolume, trades, takerBuyBaseVolume, takerBuyQuoteVolume, closeTime } = replacement;
  await db
    .update(klines)
    .set({ open, high, low, close, volume, quoteVolume, trades, takerBuyBaseVolume, takerBuyQuoteVolume, closeTime: new Date(closeTime) })
    .where(and(...inSeries(series), eq(klines.openTime, openTime)));
};
