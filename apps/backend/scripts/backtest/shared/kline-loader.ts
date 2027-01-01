import type { Kline, TimeInterval } from '@marketmind/types';
import { ABSOLUTE_MINIMUM_KLINES, BACKTEST_ENGINE } from '../../../src/constants/index.js';
import { smartBackfillKlines } from '../../../src/services/binance/binance-historical.js';
import { klineQueries } from '../../../src/services/database/klineQueries.js';
import { getIntervalMs } from '../../../src/utils/interval-ms.js';
import { mapDbKlinesToApi } from '../../../src/utils/kline-mapper.js';
import { fmt, log } from './output.js';

const MARKET_TYPE = 'FUTURES';
const RELIABLE_COVERAGE = 0.9;

export type LoadKlines = (symbol: string, interval: TimeInterval) => Promise<Kline[]>;

interface LoadedKlines {
  symbol: string;
  interval: TimeInterval;
  loadedCount: number;
  expectedCount: number;
}

export interface KlineLoadLog {
  onStart?: (symbol: string, interval: TimeInterval) => void;
  onBackfill: (symbol: string, storedCount: number) => void;
  onBackfilled?: (storedCount: number) => void;
  onStored?: (storedCount: number) => void;
  onLoaded?: (loaded: LoadedKlines) => void;
}

export const STEP_BY_STEP_LOG: KlineLoadLog = {
  onStart: (symbol, interval) => log(`  [Prefetch] ${symbol}/${interval}...`),
  onBackfill: (_symbol, storedCount) => log(`    DB has ${storedCount} klines, backfilling...`),
  onBackfilled: (storedCount) => log(`    After backfill: ${storedCount} klines`),
  onStored: (storedCount) => log(`    Loaded ${storedCount} klines from DB`),
};

const warnAboutLowCoverage = ({ symbol, interval, loadedCount, expectedCount }: LoadedKlines): void => {
  const coverage = loadedCount / expectedCount;
  if (coverage >= RELIABLE_COVERAGE) return;
  log(`    [Warning] ${symbol}/${interval}: only ${loadedCount}/${expectedCount} klines (${fmt(coverage * 100)}%) — results may be unreliable`);
};

export const STEP_BY_STEP_LOG_WITH_COVERAGE: KlineLoadLog = { ...STEP_BY_STEP_LOG, onLoaded: warnAboutLowCoverage };

interface KlineLoaderOptions {
  startDate: string;
  endDate: string;
  loadLog: KlineLoadLog;
}

export const createKlineLoader = ({ startDate, endDate, loadLog }: KlineLoaderOptions): LoadKlines => {
  const cache = new Map<string, Kline[]>();
  const endTime = new Date(endDate);

  return async (symbol, interval) => {
    const cacheKey = `${symbol}:${interval}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    loadLog.onStart?.(symbol, interval);

    const intervalMs = getIntervalMs(interval);
    const startTime = new Date(new Date(startDate).getTime() - BACKTEST_ENGINE.EMA200_WARMUP_BARS * intervalMs);
    const expectedCount = Math.ceil((endTime.getTime() - startTime.getTime()) / intervalMs);
    const readStored = () => klineQueries.findMany({ symbol, interval, marketType: MARKET_TYPE, startTime, endTime });

    let stored = await readStored();
    if (stored.length < ABSOLUTE_MINIMUM_KLINES) {
      loadLog.onBackfill(symbol, stored.length);
      await smartBackfillKlines(symbol, interval, expectedCount, MARKET_TYPE);
      stored = await readStored();
      loadLog.onBackfilled?.(stored.length);
    } else {
      loadLog.onStored?.(stored.length);
    }

    const klines = mapDbKlinesToApi(stored);
    cache.set(cacheKey, klines);
    loadLog.onLoaded?.({ symbol, interval, loadedCount: klines.length, expectedCount });
    return klines;
  };
};
