import { and, eq } from 'drizzle-orm';
import { API_VALIDATION_RECENT_COUNT, CORRUPTION_CHECK_KLINES, MAINTENANCE_KLINES, TIME_MS } from '../../constants';
import { db } from '../../db';
import { klines } from '../../db/schema';
import { logger } from '../../logging/logger';
import { getIntervalMilliseconds } from '../binance/binance-historical';
import { fetchBinanceKlinesBatch, type BinanceKline } from '../klines/binance-klines';
import { corruptionOf, mismatchesWithExchange, spikeCorruptionOf, staleCorruptionOf } from '../klines/kline-validator';
import { inSeries, readKlinesSince, replaceStoredKline, type StoredKline } from '../klines/stored-klines';
import type { ActivePair } from './types';

const SETTLING_TIME_MS = 2 * TIME_MS.SECOND;
const ALIGNMENT_TOLERANCE_MS = TIME_MS.SECOND;
const NON_UNIFORM_INTERVALS = new Set(['1w', '1M', '1y']);

export const fetchKlinesCovering = async (
  { symbol, interval, marketType }: ActivePair,
  storedKlines: StoredKline[],
): Promise<Map<number, BinanceKline>> => {
  if (storedKlines.length === 0) return new Map();
  const openTimes = storedKlines.map(({ openTime }) => openTime.getTime());
  return fetchBinanceKlinesBatch(symbol, interval, Math.min(...openTimes), Math.max(...openTimes), marketType);
};

const findCorruptedByShape = (storedKlines: StoredKline[]): StoredKline[] =>
  storedKlines.filter((kline, index) => {
    const previous = storedKlines[index - 1] ?? null;
    const next = storedKlines[index + 1] ?? null;
    return corruptionOf(kline) ?? staleCorruptionOf(kline, previous, next) ?? spikeCorruptionOf(kline, previous, next);
  });

const findDifferentFromExchange = async (pair: ActivePair, storedKlines: StoredKline[]): Promise<StoredKline[]> => {
  const exchangeKlines = await fetchKlinesCovering(pair, storedKlines);
  return storedKlines.filter((kline) => {
    const exchangeKline = exchangeKlines.get(kline.openTime.getTime());
    return exchangeKline !== undefined && mismatchesWithExchange(kline, exchangeKline).length > 0;
  });
};

export const detectAndFixCorruptedKlines = async (pair: ActivePair, silent = false): Promise<{ corruptedFound: number; fixed: number }> => {
  const now = Date.now();
  const recentKlines = await readKlinesSince(pair, new Date(now - CORRUPTION_CHECK_KLINES * getIntervalMilliseconds(pair.interval)));

  const corruptedByShape = findCorruptedByShape(recentKlines);
  const openTimesFound = new Set(corruptedByShape.map(({ openTime }) => openTime.getTime()));
  const stillTrusted = recentKlines
    .filter(({ closeTime }) => now >= closeTime.getTime() + SETTLING_TIME_MS)
    .slice(-API_VALIDATION_RECENT_COUNT)
    .filter(({ openTime }) => !openTimesFound.has(openTime.getTime()));
  const corruptedKlines = [...corruptedByShape, ...await findDifferentFromExchange(pair, stillTrusted)];

  const replacements = await fetchKlinesCovering(pair, corruptedKlines);
  let fixed = 0;
  for (const { openTime } of corruptedKlines) {
    const replacement = replacements.get(openTime.getTime());
    if (!replacement) continue;
    await replaceStoredKline(pair, openTime, replacement);
    fixed++;
  }

  if (!silent && fixed > 0) {
    const { symbol, interval, marketType } = pair;
    logger.info({ symbol, interval, marketType, fixed, total: corruptedKlines.length }, 'Fixed corrupted klines (batch)');
  }

  return { corruptedFound: corruptedKlines.length, fixed };
};

export const detectAndFixMisalignedKlines = async (pair: ActivePair): Promise<number> => {
  if (NON_UNIFORM_INTERVALS.has(pair.interval)) return 0;

  const intervalMs = getIntervalMilliseconds(pair.interval);
  const recentKlines = await readKlinesSince(pair, new Date(Date.now() - MAINTENANCE_KLINES * intervalMs));
  const misaligned = recentKlines.filter(({ openTime }) => {
    const alignedTime = Math.round(openTime.getTime() / intervalMs) * intervalMs;
    return Math.abs(openTime.getTime() - alignedTime) > ALIGNMENT_TOLERANCE_MS;
  });

  let deleted = 0;
  for (const { openTime } of misaligned) {
    try {
      await db.delete(klines).where(and(...inSeries(pair), eq(klines.openTime, openTime)));
      deleted++;
      logger.info({ symbol: pair.symbol, interval: pair.interval, openTime: openTime.toISOString() }, '[KlineMaintenance] Deleted misaligned kline (temporal gap)');
    } catch (error) {
      logger.error({ kline: { openTime }, error }, '[KlineMaintenance] Error deleting misaligned kline');
    }
  }

  return deleted;
};
