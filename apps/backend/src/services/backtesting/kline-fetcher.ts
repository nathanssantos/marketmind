import { INTERVAL_MS, type ExchangeId, type Interval, type Kline, type MarketType } from '@marketmind/types';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { ABSOLUTE_MINIMUM_KLINES, TIME_MS } from '../../constants';
import { db } from '../../db';
import { klines as klinesTable } from '../../db/schema';
import { mapDbKlinesReversed } from '../../utils/kline-mapper';
import { smartBackfillKlines } from '../binance/binance-historical';
import { smartBackfillIBKlines } from '../klines/ib-historical';
import { getKlineMaintenance } from '../kline-maintenance';
import { logger } from '../../logging/logger';

const GAP_TOLERANCE_MS = 1000;
const DEFAULT_INTERVAL_MS = 4 * TIME_MS.HOUR;

const INTERVAL_DURATIONS: Partial<Record<string, number>> = INTERVAL_MS;

const hasGaps = (klines: Kline[], intervalMs: number): boolean =>
  klines.some(({ openTime }, index) => {
    const next = klines[index + 1];
    return next !== undefined && Math.abs(next.openTime - openTime - intervalMs) > GAP_TOLERANCE_MS;
  });

export const getIntervalMs = (interval: string): number => INTERVAL_DURATIONS[interval] ?? DEFAULT_INTERVAL_MS;

interface BackfillRequest {
  symbol: string;
  interval: Interval;
  marketType: MarketType;
  startTime: Date;
  endTime: Date;
  isInteractiveBrokers: boolean;
}

const backfill = async ({ symbol, interval, marketType, startTime, endTime, isInteractiveBrokers }: BackfillRequest): Promise<void> => {
  const { getCustomSymbolService } = await import('../custom-symbols/custom-symbol-service');
  const customSymbols = getCustomSymbolService();
  if (customSymbols?.isCustomSymbol(symbol)) {
    await customSymbols.backfillKlines(symbol, interval, { from: startTime, to: endTime });
    logger.debug({ symbol, interval }, '[KlineFetcher] Custom symbol backfill complete');
    return;
  }

  const expectedKlines = Math.ceil((endTime.getTime() - startTime.getTime()) / getIntervalMs(interval));
  const { downloaded, totalInDb } = isInteractiveBrokers
    ? await smartBackfillIBKlines(symbol, interval, expectedKlines)
    : await smartBackfillKlines(symbol, interval, expectedKlines, marketType);
  logger.debug({ symbol, interval, exchange: isInteractiveBrokers ? 'IB' : 'Binance', downloaded, totalInDb }, '[KlineFetcher] Backfill complete');
};

export const fetchKlinesFromDbWithBackfill = async (
  symbol: string,
  interval: Interval,
  requestedMarketType: MarketType,
  startTime: Date,
  endTime: Date,
  exchange?: ExchangeId,
): Promise<Kline[]> => {
  const isInteractiveBrokers = exchange === 'INTERACTIVE_BROKERS';
  const marketType = isInteractiveBrokers ? 'SPOT' : requestedMarketType;

  const readStored = async (): Promise<Kline[]> => mapDbKlinesReversed(await db.query.klines.findMany({
    where: and(
      eq(klinesTable.symbol, symbol),
      eq(klinesTable.interval, interval),
      eq(klinesTable.marketType, marketType),
      gte(klinesTable.openTime, startTime),
      lte(klinesTable.openTime, endTime),
    ),
    orderBy: [desc(klinesTable.openTime)],
  }));

  let klines = await readStored();
  if (klines.length < ABSOLUTE_MINIMUM_KLINES) {
    await backfill({ symbol, interval, marketType, startTime, endTime, isInteractiveBrokers });
    klines = await readStored();
  }
  if (!hasGaps(klines, getIntervalMs(interval))) return klines;

  await getKlineMaintenance().forceCheckSymbol(symbol, interval, marketType);
  return readStored();
};
