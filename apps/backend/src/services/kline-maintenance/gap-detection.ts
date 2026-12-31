import { alignToIntervalStart, countOpenTimesBetween, getNextOpenTime, getPreviousOpenTime, type Kline, type MarketType } from '@marketmind/types';
import { and, asc, gte, lte } from 'drizzle-orm';
import { MAINTENANCE_KLINES } from '../../constants';
import { db } from '../../db';
import { klines } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { hasCandleClosed } from '../../utils/candle-close';
import { fetchFuturesKlinesFromAPI, fetchHistoricalKlinesFromAPI } from '../binance/binance-historical';
import { getIntervalMs } from '../../utils/interval-ms';
import { isCustomSymbol } from '../custom-symbols/custom-symbol-registry';
import { inSeries } from '../klines/stored-klines';
import { findMaintenanceLog, recordEarliestKline } from './maintenance-log';
import type { ActivePair, GapInfo } from './types';

const MIN_GAP_SIZE_TO_FILL = 1;
const GAP_BATCH_SIZE = 3;

const BINANCE_LAUNCH: Record<MarketType, number> = {
  SPOT: new Date('2017-08-17').getTime(),
  FUTURES: new Date('2019-09-08').getTime(),
};

const gapsBetween = (pair: ActivePair, openTimes: number[]): GapInfo[] =>
  openTimes.slice(1).flatMap((openTime, index) => {
    const previousOpenTime = openTimes[index] ?? openTime;
    const expectedOpenTime = getNextOpenTime(previousOpenTime, pair.interval);
    const missingCandles = openTime > expectedOpenTime ? countOpenTimesBetween(expectedOpenTime, openTime, pair.interval) : 0;
    if (missingCandles < MIN_GAP_SIZE_TO_FILL) return [];
    return [{
      ...pair,
      gapStart: new Date(expectedOpenTime),
      gapEnd: new Date(getPreviousOpenTime(openTime, pair.interval)),
      missingCandles,
    }];
  });

const gapBefore = (pair: ActivePair, firstOpenTime: number, startTime: Date): GapInfo[] => {
  if (firstOpenTime <= startTime.getTime()) return [];
  const missingCandles = countOpenTimesBetween(alignToIntervalStart(startTime.getTime(), pair.interval), firstOpenTime, pair.interval);
  if (missingCandles < MIN_GAP_SIZE_TO_FILL) return [];
  return [{ ...pair, gapStart: startTime, gapEnd: new Date(getPreviousOpenTime(firstOpenTime, pair.interval)), missingCandles }];
};

const gapAfter = (pair: ActivePair, lastOpenTime: number, now: number): GapInfo[] => {
  const lastClosedOpenTime = getPreviousOpenTime(alignToIntervalStart(now, pair.interval), pair.interval);
  const missingCandles = countOpenTimesBetween(lastOpenTime, lastClosedOpenTime, pair.interval);
  if (missingCandles < MIN_GAP_SIZE_TO_FILL) return [];
  return [{ ...pair, gapStart: new Date(getNextOpenTime(lastOpenTime, pair.interval)), gapEnd: new Date(lastClosedOpenTime), missingCandles }];
};

export const detectGaps = async (pair: ActivePair): Promise<GapInfo[]> => {
  if (isCustomSymbol(pair.symbol)) return [];

  const now = Date.now();
  const earliestOpenTime = (await findMaintenanceLog(pair))?.earliestKlineDate?.getTime();
  const lookbackStart = now - MAINTENANCE_KLINES * getIntervalMs(pair.interval);
  const startTime = new Date(Math.max(lookbackStart, earliestOpenTime ?? BINANCE_LAUNCH[pair.marketType]));
  const endTime = new Date(now);

  const storedKlines = await db.query.klines.findMany({
    where: and(...inSeries(pair), gte(klines.openTime, startTime), lte(klines.openTime, endTime)),
    orderBy: [asc(klines.openTime)],
  });
  const openTimes = storedKlines.map(({ openTime }) => openTime.getTime());
  const [firstOpenTime] = openTimes;
  const lastOpenTime = openTimes.at(-1);

  if (firstOpenTime === undefined || lastOpenTime === undefined) {
    return earliestOpenTime ? [] : [{ ...pair, gapStart: startTime, gapEnd: endTime, missingCandles: MAINTENANCE_KLINES }];
  }

  return [
    ...(earliestOpenTime ? [] : gapBefore(pair, firstOpenTime, startTime)),
    ...gapsBetween(pair, openTimes),
    ...gapAfter(pair, lastOpenTime, now),
  ];
};

const rememberEarliestKline = async (pair: ActivePair): Promise<void> => {
  const earliest = await db.query.klines.findFirst({ where: and(...inSeries(pair)), orderBy: [asc(klines.openTime)] });
  if (earliest) await recordEarliestKline(pair, earliest.openTime);
};

const insertKline = async ({ symbol, interval, marketType }: ActivePair, kline: Kline): Promise<boolean> => {
  const { open, high, low, close, volume, quoteVolume, trades, takerBuyBaseVolume, takerBuyQuoteVolume } = kline;
  try {
    await db
      .insert(klines)
      .values({
        symbol, interval, marketType,
        openTime: new Date(kline.openTime),
        closeTime: new Date(kline.closeTime),
        open, high, low, close, volume, quoteVolume, trades, takerBuyBaseVolume, takerBuyQuoteVolume,
      })
      .onConflictDoNothing();
    return true;
  } catch (error) {
    logger.error({ error: serializeError(error) }, 'Error inserting kline');
    return false;
  }
};

export const fillGap = async (gap: GapInfo, silent = false): Promise<number> => {
  const { symbol, interval, marketType, gapStart, gapEnd, missingCandles } = gap;
  if (isCustomSymbol(symbol)) {
    if (!silent) logger.debug({ symbol, interval, marketType }, '[gap-fill] Skipped — custom symbol uses CustomSymbolService backfill');
    return 0;
  }

  if (!silent) {
    logger.info(
      { symbol, interval, marketType, gapStart: gapStart.toISOString(), gapEnd: gapEnd.toISOString(), missingCandles },
      'Filling gap'
    );
  }

  try {
    const fetchKlines = marketType === 'FUTURES' ? fetchFuturesKlinesFromAPI : fetchHistoricalKlinesFromAPI;
    const requestedAt = Date.now();
    const fetchedKlines = await fetchKlines(symbol, interval, gapStart, gapEnd);

    let inserted = 0;
    for (const kline of fetchedKlines) {
      if (hasCandleClosed(kline.closeTime, requestedAt) && await insertKline(gap, kline)) inserted++;
    }

    if (inserted > 0 && !silent) logger.info({ symbol, interval, marketType, inserted }, 'Gap filled successfully');
    if (inserted > 0 || fetchedKlines.length === 0) await rememberEarliestKline(gap);
    return inserted;
  } catch (error) {
    logger.error({ gap, error }, 'Error filling gap');
    return 0;
  }
};

export const fillGaps = async (gaps: GapInfo[], silent = false): Promise<number> => {
  let filled = 0;
  for (let index = 0; index < gaps.length; index += GAP_BATCH_SIZE) {
    const batch = gaps.slice(index, index + GAP_BATCH_SIZE);
    const filledByGap = await Promise.all(batch.map((gap) => fillGap(gap, silent).catch(() => 0)));
    filled += filledByGap.reduce((sum, count) => sum + count, 0);
  }
  return filled;
};
