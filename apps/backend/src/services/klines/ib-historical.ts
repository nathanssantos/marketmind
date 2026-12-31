import { INTERVAL_MS, type Interval, type Kline } from '@marketmind/types';
import { and, asc, gte } from 'drizzle-orm';
import { db } from '../../db';
import { klines as klinesTable } from '../../db/schema';
import { IB_OPTIMAL_DURATION } from '../../exchange/interactive-brokers/constants';
import { IBKlineStream } from '../../exchange/interactive-brokers/kline-stream';
import { logger } from '../../logging/logger';
import { hasCandleClosed } from '../../utils/candle-close';
import { serializeError } from '../../utils/errors';
import type { SmartBackfillResult } from '../binance/binance-historical';
import type { CandleSeriesKey } from './candle-series-key';
import { inSeries } from './stored-klines';

const DEFAULT_DURATION = '1 M';
const ENOUGH_KLINES_RATIO = 0.8;
const INSERT_BATCH_SIZE = 500;

const DURATION_BY_INTERVAL = new Map<string, string>(Object.entries(IB_OPTIMAL_DURATION));
const MS_BY_INTERVAL = new Map<string, number>(Object.entries(INTERVAL_MS));

const countKlinesSince = async (series: CandleSeriesKey, from: Date): Promise<number> => {
  const rows = await db
    .select({ openTime: klinesTable.openTime })
    .from(klinesTable)
    .where(and(...inSeries(series), gte(klinesTable.openTime, from)))
    .orderBy(asc(klinesTable.openTime));
  return rows.length;
};

const storeIBKlines = async (ibKlines: Kline[], { symbol, interval, marketType }: CandleSeriesKey): Promise<number> => {
  const rows = ibKlines.map(({ openTime, closeTime, open, high, low, close, volume, quoteVolume, trades, takerBuyBaseVolume, takerBuyQuoteVolume }) => ({
    symbol, interval, marketType,
    openTime: new Date(openTime),
    closeTime: new Date(closeTime),
    open, high, low, close, volume, quoteVolume, trades, takerBuyBaseVolume, takerBuyQuoteVolume,
  }));

  for (let index = 0; index < rows.length; index += INSERT_BATCH_SIZE) {
    await db.insert(klinesTable).values(rows.slice(index, index + INSERT_BATCH_SIZE)).onConflictDoNothing();
  }
  return rows.length;
};

export const smartBackfillIBKlines = async (symbol: string, interval: Interval, targetCount: number): Promise<SmartBackfillResult> => {
  const series: CandleSeriesKey = { symbol, interval, marketType: 'SPOT' };
  const targetStart = new Date(Date.now() - (MS_BY_INTERVAL.get(interval) ?? INTERVAL_MS['1h']) * targetCount);
  const hasEnough = (count: number): boolean => count >= targetCount * ENOUGH_KLINES_RATIO;

  const storedCount = await countKlinesSince(series, targetStart);
  if (hasEnough(storedCount)) return { totalInDb: storedCount, downloaded: 0, gaps: 0, alreadyComplete: true };

  try {
    const duration = DURATION_BY_INTERVAL.get(interval) ?? DEFAULT_DURATION;
    logger.info({ symbol, interval, duration }, '[IB Backfill] Fetching historical data from IB Gateway');

    const requestedAt = Date.now();
    const ibKlines = await new IBKlineStream().getHistoricalData(symbol, interval, duration, undefined, false);
    let downloaded = 0;
    if (ibKlines.length > 0) {
      downloaded = await storeIBKlines(ibKlines.filter(({ closeTime }) => hasCandleClosed(closeTime, requestedAt)), series);
      logger.info({ symbol, interval, downloaded }, '[IB Backfill] Stored klines from IB Gateway');
    }

    const updatedCount = await countKlinesSince(series, targetStart);
    return { totalInDb: updatedCount, downloaded, gaps: 0, alreadyComplete: hasEnough(updatedCount) };
  } catch (error) {
    logger.warn({ symbol, interval, error: serializeError(error) }, '[IB Backfill] Failed to fetch from IB Gateway, using existing DB data only');
    return { totalInDb: storedCount, downloaded: 0, gaps: 0, alreadyComplete: storedCount > 0 };
  }
};
