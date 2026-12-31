import type { Interval, MarketType } from '@marketmind/types';
import { INTERVAL_MS, TIME_MS, alignToIntervalStart, getNextOpenTime, getPreviousOpenTime } from '@marketmind/types';
import { and, asc, eq, gte, lt } from 'drizzle-orm';
import { ABSOLUTE_MINIMUM_KLINES, AUTO_TRADING_API, AUTO_TRADING_BATCH } from '../../constants';
import { db } from '../../db';
import { klines } from '../../db/schema';
import { hasCandleClosed } from '../../utils/candle-close';
import { withRetryFetch } from './retry';
import { logger, serializeError } from '../../logging/logger';

type BinanceKlineTuple = [
  openTime: number,
  open: string,
  high: string,
  low: string,
  close: string,
  volume: string,
  closeTime: number,
  quoteVolume: string,
  trades: number,
  takerBuyBaseVolume?: string,
  takerBuyQuoteVolume?: string,
  unused?: string,
];

interface ParsedKline {
  openTime: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  closeTime: number;
  quoteVolume: string;
  trades: number;
  takerBuyBaseVolume: string;
  takerBuyQuoteVolume: string;
}

interface KlineRange {
  symbol: string;
  interval: Interval;
  startTime: number;
  endTime: number;
}

interface KlinePage {
  klines: ParsedKline[];
  requestedAt: number;
}

interface KlineSource {
  url: string;
  name: string;
}

interface KlineGap {
  start: number;
  end: number;
  type: 'start' | 'end' | 'internal';
}

const BATCH_SIZE = AUTO_TRADING_BATCH.KLINE_FETCH_BATCH_SIZE;
const RATE_LIMIT_DELAY = AUTO_TRADING_API.RATE_LIMIT_DELAY_MS;
const GAP_TOLERANCE_MULTIPLIER = AUTO_TRADING_API.GAP_TOLERANCE_MULTIPLIER;

const FIRST_KLINE_TIME: Record<MarketType, number> = {
  SPOT: Date.parse('2017-08-17'),
  FUTURES: Date.parse('2019-09-08'),
};

const KLINES_URL: Record<MarketType, string> = {
  SPOT: 'https://api.binance.com/api/v3/klines',
  FUTURES: 'https://fapi.binance.com/fapi/v1/klines',
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const getIntervalMilliseconds = (interval: Interval): number =>
  (INTERVAL_MS as Partial<Record<string, number>>)[interval] ?? TIME_MS.MINUTE;

const toParsedKline = (candle: BinanceKlineTuple): ParsedKline => ({
  openTime: candle[0],
  open: candle[1],
  high: candle[2],
  low: candle[3],
  close: candle[4],
  volume: candle[5],
  closeTime: candle[6],
  quoteVolume: candle[7],
  trades: candle[8],
  takerBuyBaseVolume: candle[9] ?? '0',
  takerBuyQuoteVolume: candle[10] ?? '0',
});

async function* readKlinePages(source: KlineSource, { symbol, interval, startTime, endTime }: KlineRange): AsyncGenerator<KlinePage> {
  const intervalMs = getIntervalMilliseconds(interval);
  let currentStartTime = startTime;

  while (currentStartTime < endTime) {
    const requestedAt = Date.now();
    const response = await withRetryFetch(
      `${source.url}?symbol=${symbol}&interval=${interval}&startTime=${currentStartTime}&limit=${BATCH_SIZE}`,
    );
    if (!response.ok) throw new Error(`${source.name} API error: ${response.status} ${response.statusText}`);

    const candles = (await response.json()) as BinanceKlineTuple[];
    const lastCandle = candles.at(-1);
    if (!lastCandle) return;

    yield { klines: candles.map(toParsedKline), requestedAt };
    currentStartTime = lastCandle[0] + intervalMs;

    await sleep(RATE_LIMIT_DELAY);
  }
}

export const backfillHistoricalKlines = async (
  symbol: string,
  interval: Interval,
  startTime: Date,
  endTime: Date = new Date(),
  marketType: MarketType = 'FUTURES'
): Promise<number> => {
  const effectiveStartTime = new Date(Math.max(startTime.getTime(), FIRST_KLINE_TIME[marketType]));

  logger.trace(
    { symbol, interval, marketType, startTime: effectiveStartTime.toISOString(), endTime: endTime.toISOString() },
    'Starting historical klines backfill'
  );

  const source = { url: KLINES_URL[marketType], name: `Binance ${marketType}` };
  const range = { symbol, interval, startTime: effectiveStartTime.getTime(), endTime: endTime.getTime() };
  let totalInserted = 0;

  try {
    for await (const page of readKlinePages(source, range)) {
      const closedKlines = page.klines
        .filter((kline) => hasCandleClosed(kline.closeTime, page.requestedAt))
        .map((kline) => ({
          ...kline,
          symbol,
          interval,
          marketType,
          openTime: new Date(kline.openTime),
          closeTime: new Date(kline.closeTime),
        }));

      if (closedKlines.length > 0) await db.insert(klines).values(closedKlines).onConflictDoNothing();

      totalInserted += closedKlines.length;
      logger.trace({ inserted: closedKlines.length, total: totalInserted }, 'Inserted klines batch');
    }
  } catch (error) {
    logger.error({ error: serializeError(error), marketType }, 'Error fetching historical klines');
    throw error;
  }

  logger.trace({ symbol, interval, marketType, totalInserted }, 'Historical klines backfill complete');
  return totalInserted;
};

const fetchAllKlines = async (source: KlineSource, range: KlineRange, label: string): Promise<ParsedKline[]> => {
  const { symbol, interval, startTime, endTime } = range;
  logger.trace(
    { symbol, interval, startTime: new Date(startTime).toISOString(), endTime: new Date(endTime).toISOString() },
    `Fetching ${label} klines from ${source.name} API`
  );

  const allKlines: ParsedKline[] = [];
  try {
    for await (const page of readKlinePages(source, range)) allKlines.push(...page.klines);
  } catch (error) {
    logger.error({ error: serializeError(error) }, `Error fetching ${label} klines from API`);
    throw error;
  }

  logger.trace({ symbol, interval, totalFetched: allKlines.length }, `Fetched all ${label} klines`);
  return allKlines;
};

export const fetchHistoricalKlinesFromAPI = (
  symbol: string,
  interval: Interval,
  startTime: Date,
  endTime: Date = new Date()
): Promise<ParsedKline[]> =>
  fetchAllKlines(
    { url: KLINES_URL.SPOT, name: 'Binance' },
    { symbol, interval, startTime: startTime.getTime(), endTime: endTime.getTime() },
    'historical',
  );

export const fetchFuturesKlinesFromAPI = (
  symbol: string,
  interval: Interval,
  startTime: Date,
  endTime: Date = new Date()
): Promise<ParsedKline[]> =>
  fetchAllKlines(
    { url: KLINES_URL.FUTURES, name: 'Binance Futures' },
    { symbol, interval, startTime: startTime.getTime(), endTime: endTime.getTime() },
    'futures',
  );

export interface SmartBackfillResult {
  totalInDb: number;
  downloaded: number;
  gaps: number;
  alreadyComplete: boolean;
}

export interface SmartBackfillOptions {
  endTime?: number;
}

interface KlineSeries {
  symbol: string;
  interval: Interval;
  marketType: MarketType;
}

const GAP_MESSAGE: Record<KlineGap['type'], string> = {
  start: 'Smart backfill: detected gap at start (need older data)',
  end: 'Smart backfill: detected gap at end (need recent data)',
  internal: 'Smart backfill: detected internal gap',
};

const readOpenTimes = async ({ symbol, interval, marketType }: KlineSeries, from: number): Promise<number[]> => {
  const rows = await db
    .select({ openTime: klines.openTime })
    .from(klines)
    .where(
      and(
        eq(klines.symbol, symbol),
        eq(klines.interval, interval),
        eq(klines.marketType, marketType),
        gte(klines.openTime, new Date(from))
      )
    )
    .orderBy(asc(klines.openTime));
  return rows.map(({ openTime }) => openTime.getTime());
};

const findInternalGaps = (openTimes: number[], interval: Interval): KlineGap[] =>
  openTimes.slice(1).flatMap((openTime, index) => {
    const previousOpenTime = openTimes[index] ?? 0;
    const expectedDiff = getNextOpenTime(previousOpenTime, interval) - previousOpenTime;
    if (openTime - previousOpenTime <= expectedDiff * GAP_TOLERANCE_MULTIPLIER) return [];
    return [{ start: getNextOpenTime(previousOpenTime, interval), end: getPreviousOpenTime(openTime, interval), type: 'internal' as const }];
  });

const findGaps = (openTimes: number[], interval: Interval, wanted: { start: number; end: number }): KlineGap[] => {
  const [oldest] = openTimes;
  const newest = openTimes.at(-1);
  if (oldest === undefined || newest === undefined) return [];

  const tolerance = getIntervalMilliseconds(interval) * GAP_TOLERANCE_MULTIPLIER;
  const gaps: KlineGap[] = [];
  if (oldest > wanted.start + tolerance) {
    gaps.push({ start: wanted.start, end: getPreviousOpenTime(oldest, interval), type: 'start' });
  }
  if (newest < wanted.end - tolerance) {
    gaps.push({ start: getNextOpenTime(newest, interval), end: wanted.end, type: 'end' });
  }
  return [...gaps, ...findInternalGaps(openTimes, interval)];
};

const describeGap = ({ start, end }: KlineGap): { gapStart: string; gapEnd: string } =>
  ({ gapStart: new Date(start).toISOString(), gapEnd: new Date(end).toISOString() });

const fillGaps = async (series: KlineSeries, gaps: KlineGap[]): Promise<{ downloaded: number; unfilled: number }> => {
  let totalDownloaded = 0;
  let unfilled = 0;

  for (const gap of gaps) {
    const downloaded = await backfillHistoricalKlines(
      series.symbol,
      series.interval,
      new Date(gap.start),
      new Date(gap.end),
      series.marketType
    );
    totalDownloaded += downloaded;
    if (downloaded > 0) continue;

    if (gap.type !== 'start') {
      unfilled += 1;
      continue;
    }
    logger.trace(
      { ...series, gapStart: new Date(gap.start).toISOString() },
      'Smart backfill: no older data available (reached listing date)'
    );
  }

  return { downloaded: totalDownloaded, unfilled };
};

export const smartBackfillKlines = async (
  symbol: string,
  interval: Interval,
  targetCount: number,
  marketType: MarketType = 'FUTURES',
  options: SmartBackfillOptions = {}
): Promise<SmartBackfillResult> => {
  const series: KlineSeries = { symbol, interval, marketType };
  const lastClosedCandleEndTime = alignToIntervalStart(Date.now(), interval) - 1;
  const effectiveEndTime = Math.min(options.endTime ?? lastClosedCandleEndTime, lastClosedCandleEndTime);
  const targetStartTime = Math.max(
    effectiveEndTime - getIntervalMilliseconds(interval) * targetCount,
    FIRST_KLINE_TIME[marketType],
  );

  const openTimes = await readOpenTimes(series, targetStartTime);

  if (openTimes.length === 0) {
    logger.info({ ...series, targetCount }, '> [SmartBackfill] No existing data, downloading full range');
    const downloaded = await backfillHistoricalKlines(
      symbol,
      interval,
      new Date(targetStartTime),
      new Date(effectiveEndTime),
      marketType
    );
    const isComplete = downloaded === 0;
    return { totalInDb: downloaded, downloaded, gaps: isComplete ? 0 : 1, alreadyComplete: isComplete };
  }

  const gaps = findGaps(openTimes, interval, { start: targetStartTime, end: effectiveEndTime });
  if (gaps.length === 0) {
    logger.trace({ ...series, currentCount: openTimes.length }, '[SmartBackfill] Data complete');
    return { totalInDb: openTimes.length, downloaded: 0, gaps: 0, alreadyComplete: true };
  }

  for (const gap of gaps) logger.trace({ ...series, ...describeGap(gap) }, GAP_MESSAGE[gap.type]);
  logger.trace({ ...series, gapsCount: gaps.length }, '[SmartBackfill] Filling gaps');

  const { downloaded, unfilled } = await fillGaps(series, gaps);
  const totalInDb = (await readOpenTimes(series, targetStartTime)).length;

  const isOperationallyComplete = totalInDb >= ABSOLUTE_MINIMUM_KLINES || unfilled === 0;
  const reportedGaps = isOperationallyComplete ? 0 : unfilled;

  logger.trace({ ...series, finalCount: totalInDb, downloaded, gaps: reportedGaps }, '[SmartBackfill] Complete');

  return { totalInDb, downloaded, gaps: reportedGaps, alreadyComplete: isOperationallyComplete };
};

export interface AggregatedKline {
  symbol: string;
  interval: '1y';
  marketType: MarketType;
  openTime: Date;
  closeTime: Date;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  quoteVolume: string;
  trades: number;
  takerBuyBaseVolume: string;
  takerBuyQuoteVolume: string;
}

export const aggregateYearlyKline = async (
  symbol: string,
  year: number,
  marketType: MarketType = 'FUTURES'
): Promise<AggregatedKline | null> => {
  const startTime = new Date(Date.UTC(year, 0, 1));
  const endTime = new Date(Date.UTC(year + 1, 0, 1));

  const monthlyKlines = await db
    .select()
    .from(klines)
    .where(
      and(
        eq(klines.symbol, symbol),
        eq(klines.interval, '1M'),
        eq(klines.marketType, marketType),
        gte(klines.openTime, startTime),
        lt(klines.openTime, endTime)
      )
    )
    .orderBy(asc(klines.openTime));

  if (monthlyKlines.length === 0) {
    logger.warn({ symbol, year, marketType }, 'No monthly klines found for yearly aggregation');
    return null;
  }

  const firstKline = monthlyKlines[0];
  const lastKline = monthlyKlines[monthlyKlines.length - 1];

  if (!firstKline || !lastKline) return null;

  const sumOf = (read: (kline: typeof klines.$inferSelect) => number): number =>
    monthlyKlines.reduce((sum, kline) => sum + read(kline), 0);
  const high = Math.max(...monthlyKlines.map((k) => parseFloat(k.high)));
  const low = Math.min(...monthlyKlines.map((k) => parseFloat(k.low)));
  const volume = sumOf((k) => parseFloat(k.volume));
  const quoteVolume = sumOf((k) => parseFloat(k.quoteVolume ?? '0'));
  const trades = sumOf((k) => k.trades ?? 0);
  const takerBuyBaseVolume = sumOf((k) => parseFloat(k.takerBuyBaseVolume ?? '0'));
  const takerBuyQuoteVolume = sumOf((k) => parseFloat(k.takerBuyQuoteVolume ?? '0'));

  return {
    symbol,
    interval: '1y',
    marketType,
    openTime: firstKline.openTime,
    closeTime: lastKline.closeTime,
    open: firstKline.open,
    high: high.toString(),
    low: low.toString(),
    close: lastKline.close,
    volume: volume.toString(),
    quoteVolume: quoteVolume.toString(),
    trades,
    takerBuyBaseVolume: takerBuyBaseVolume.toString(),
    takerBuyQuoteVolume: takerBuyQuoteVolume.toString(),
  };
};

export const aggregateYearlyKlines = async (
  symbol: string,
  marketType: MarketType = 'FUTURES',
  limit = 10
): Promise<AggregatedKline[]> => {
  const currentYear = new Date().getFullYear();
  const startYear = new Date(FIRST_KLINE_TIME[marketType]).getUTCFullYear();

  const years: number[] = [];
  for (let year = currentYear; year >= startYear && years.length < limit; year--) {
    years.push(year);
  }

  const aggregatedKlines: AggregatedKline[] = [];

  for (const year of years) {
    const kline = await aggregateYearlyKline(symbol, year, marketType);
    if (kline) aggregatedKlines.push(kline);
  }

  return aggregatedKlines.reverse();
};
