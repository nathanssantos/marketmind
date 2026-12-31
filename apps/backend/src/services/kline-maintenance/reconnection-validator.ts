import type { OHLCMismatchEntry } from '@marketmind/logger';
import { logger } from '../../logging/logger';
import { outputReconnectionValidationResults } from '../auto-trading/watcher-batch-logger';
import { getIntervalMilliseconds } from '../binance/binance-historical';
import { mismatchesWithExchange } from '../klines/kline-validator';
import { readKlinesSince, replaceStoredKline } from '../klines/stored-klines';
import { fetchKlinesCovering } from './corruption-detection';
import { detectGaps, fillGaps } from './gap-detection';
import { recordGapCheck } from './maintenance-log';
import type { ActivePair } from './types';

const KLINES_TO_VALIDATE = 1000;
const API_DELAY_MS = 100;

interface PairValidation {
  checked: number;
  fixed: number;
  mismatches: OHLCMismatchEntry[];
}

const replaceDifferentKlines = async (pair: ActivePair): Promise<PairValidation> => {
  const recentKlines = await readKlinesSince(pair, new Date(Date.now() - KLINES_TO_VALIDATE * getIntervalMilliseconds(pair.interval)));
  const validation: PairValidation = { checked: recentKlines.length, fixed: 0, mismatches: [] };
  if (recentKlines.length === 0) return validation;

  const exchangeKlines = await fetchKlinesCovering(pair, recentKlines);
  await new Promise((resolve) => setTimeout(resolve, API_DELAY_MS));

  const { symbol, interval, marketType } = pair;
  for (const kline of recentKlines) {
    const { openTime } = kline;
    const exchangeKline = exchangeKlines.get(openTime.getTime());
    if (!exchangeKline) continue;
    const mismatches = mismatchesWithExchange(kline, exchangeKline);
    if (mismatches.length === 0) continue;

    await replaceStoredKline(pair, openTime, exchangeKline);
    validation.fixed++;
    for (const { field, dbValue, apiValue } of mismatches) {
      const diffPercent = Math.abs(dbValue - apiValue) / apiValue * 100;
      validation.mismatches.push({ symbol, interval, marketType, openTime, field, dbValue, apiValue, diffPercent, fixed: true });
    }
  }
  return validation;
};

const fillPairGaps = async (pair: ActivePair): Promise<number> => {
  let filled = 0;
  try {
    const gaps = await detectGaps(pair);
    filled = await fillGaps(gaps, true);
    if (gaps.length > 0) await recordGapCheck(pair, gaps.length);
  } catch (error) {
    logger.error({ pair, error }, '[checkAfterReconnection] Error filling gaps for pair');
  }
  return filled;
};

export const checkAfterReconnection = async (activePairs: ActivePair[]): Promise<{ checked: number; fixed: number }> => {
  const startTime = new Date();
  const mismatches: OHLCMismatchEntry[] = [];
  let checked = 0;
  let fixed = 0;

  for (const pair of activePairs) {
    const validation = await replaceDifferentKlines(pair);
    checked += validation.checked;
    fixed += validation.fixed;
    mismatches.push(...validation.mismatches);
  }

  for (const pair of activePairs) fixed += await fillPairGaps(pair);

  outputReconnectionValidationResults({
    startTime,
    endTime: new Date(),
    pairsChecked: activePairs.length,
    klinesChecked: checked,
    totalMismatches: mismatches.length,
    totalFixed: fixed,
    mismatches,
  });

  return { checked, fixed };
};
