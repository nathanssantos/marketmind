import { createLogger } from '@marketmind/logger';
import type { TimeInterval, MarketType } from '@marketmind/types';
import { ABSOLUTE_MINIMUM_KLINES, BACKFILL_TARGET_KLINES, TIME_MS } from '../../constants';
import { serializeError } from '../../utils/errors';
import { binanceApiCache } from '../binance/binance-api-cache';
import { smartBackfillKlines, type SmartBackfillResult } from '../binance/binance-historical';
import { candleSeriesId } from './candle-series-key';

const log = createLogger('Kline-Prefetch');

const KLINE_TOLERANCE_PERCENT = 0.99;
const HARD_MINIMUM_KLINES = 2000;
const IP_BAN_SIGNS = ['418', 'banned', '-1003'];
const DEFAULT_BAN_MINUTES = 5;

const activeBackfills = new Map<string, Promise<SmartBackfillResult>>();

export interface PrefetchOptions {
  symbol: string;
  interval: string;
  marketType?: MarketType;
  targetCount?: number;
  silent?: boolean;
  endTime?: number;
}

export interface PrefetchResult {
  success: boolean;
  downloaded: number;
  totalInDb: number;
  gaps: number;
  alreadyComplete: boolean;
  error?: string;
}

type Series = Required<Pick<PrefetchOptions, 'symbol' | 'interval' | 'marketType'>>;

const nothingFetched = (error: string): PrefetchResult => ({ success: false, downloaded: 0, totalInDb: 0, gaps: 0, alreadyComplete: false, error });

const fetched = ({ downloaded, totalInDb, gaps, alreadyComplete }: SmartBackfillResult): PrefetchResult =>
  ({ success: true, downloaded, totalInDb, gaps, alreadyComplete });

const isActiveCustomSymbol = async (symbol: string): Promise<boolean> => {
  const { db } = await import('../../db');
  const { customSymbols } = await import('../../db/schema');
  const { and, eq } = await import('drizzle-orm');
  const customSymbol = await db.query.customSymbols.findFirst({
    where: and(eq(customSymbols.symbol, symbol.toUpperCase()), eq(customSymbols.isActive, true)),
  });
  return customSymbol !== undefined;
};

const prefetchCustomSymbol = async ({ symbol, interval, marketType }: Series, targetCount: number, silent: boolean): Promise<PrefetchResult | null> => {
  const { getCustomSymbolService } = await import('../custom-symbols/custom-symbol-service');
  const customSymbolService = getCustomSymbolService();
  if (customSymbolService) {
    if (!customSymbolService.isCustomSymbol(symbol)) return null;
    await customSymbolService.ensureKlinesBackfilled(symbol, interval as TimeInterval, targetCount);
    return { success: true, downloaded: 0, totalInDb: 0, gaps: 0, alreadyComplete: true };
  }

  if (!await isActiveCustomSymbol(symbol)) return null;
  if (!silent) log.warn('~ Skipping Binance prefetch — symbol is custom but service not ready yet', { symbol, interval, marketType });
  return nothingFetched('Custom symbol service not ready — request will succeed on retry');
};

const waitForBackfill = async (backfill: Promise<SmartBackfillResult>): Promise<PrefetchResult> => {
  try {
    return fetched(await backfill);
  } catch (error) {
    return nothingFetched(serializeError(error));
  }
};

const rememberBan = (errorMessage: string): void => {
  if (!IP_BAN_SIGNS.some((sign) => errorMessage.includes(sign))) return;
  const bannedUntil = /until\s+(\d+)/.exec(errorMessage)?.[1];
  binanceApiCache.setBanned(bannedUntil ? parseInt(bannedUntil, 10) : Date.now() + DEFAULT_BAN_MINUTES * TIME_MS.MINUTE);
};

export const prefetchKlines = async (options: PrefetchOptions): Promise<PrefetchResult> => {
  const { symbol, interval, marketType = 'FUTURES', targetCount = BACKFILL_TARGET_KLINES, silent = false, endTime } = options;
  const series: Series = { symbol, interval, marketType };

  const customSymbolResult = await prefetchCustomSymbol(series, targetCount, silent);
  if (customSymbolResult) return customSymbolResult;

  if (binanceApiCache.isBanned()) {
    const waitSeconds = Math.ceil(binanceApiCache.getBanExpiresIn() / TIME_MS.SECOND);
    if (!silent) log.warn('~ Skipping prefetch - IP banned', { ...series, waitSeconds });
    return nothingFetched(`IP banned. Try again in ${waitSeconds} seconds.`);
  }

  const key = endTime === undefined ? candleSeriesId(series) : `${candleSeriesId(series)}:${endTime}`;
  const existingBackfill = activeBackfills.get(key);
  if (existingBackfill) {
    if (!silent) log.info('~ Backfill already in progress, waiting...', series);
    return waitForBackfill(existingBackfill);
  }

  const backfill = smartBackfillKlines(symbol, interval as TimeInterval, targetCount, marketType, { endTime });
  activeBackfills.set(key, backfill);

  try {
    const result = await backfill;
    if (!silent && result.gaps > 0) {
      log.info('✓ Prefetch complete', { ...series, downloaded: result.downloaded, totalInDb: result.totalInDb, gapsFilled: result.gaps });
    }
    return fetched(result);
  } catch (error) {
    const errorMessage = serializeError(error);
    rememberBan(errorMessage);
    if (!silent) log.error('✗ Failed to prefetch klines', { ...series, error: errorMessage });
    return nothingFetched(errorMessage);
  } finally {
    activeBackfills.delete(key);
  }
};

export const prefetchKlinesAsync = (options: PrefetchOptions): void => {
  prefetchKlines(options).catch((error: unknown) => {
    log.debug('Background prefetch failed', { symbol: options.symbol, interval: options.interval, error: serializeError(error) });
  });
};

export interface KlineAvailabilityResult {
  hasSufficient: boolean;
  totalAvailable: number;
  required: number;
  apiExhausted: boolean;
}

const REQUIRED_KLINES = ABSOLUTE_MINIMUM_KLINES;
const TOLERATED_KLINES = Math.floor(REQUIRED_KLINES * KLINE_TOLERANCE_PERCENT);

const logAvailability = (series: Series, { hasSufficient, totalAvailable, required, apiExhausted }: KlineAvailabilityResult): void => {
  const details = { ...series, totalAvailable, required, toleranceThreshold: TOLERATED_KLINES };
  if (hasSufficient) {
    if (totalAvailable < required) log.info('· Symbol accepted with tolerance (API exhausted)', details);
  } else if (totalAvailable < HARD_MINIMUM_KLINES) {
    log.error('✗ Symbol has critically insufficient klines', { ...series, totalAvailable, required, hardMinimum: HARD_MINIMUM_KLINES, apiExhausted });
  } else {
    log.warn('! Symbol has insufficient klines', { ...details, apiExhausted });
  }
};

interface KlineAvailabilityCheck {
  symbol: string;
  interval: string;
  marketType?: MarketType;
  silent?: boolean;
}

export const checkKlineAvailability = async ({ symbol, interval, marketType = 'FUTURES', silent = false }: KlineAvailabilityCheck): Promise<KlineAvailabilityResult> => {
  const series: Series = { symbol, interval, marketType };
  const unavailable: KlineAvailabilityResult = { hasSufficient: false, totalAvailable: 0, required: REQUIRED_KLINES, apiExhausted: false };

  try {
    const { success, error, alreadyComplete, gaps, totalInDb } = await prefetchKlines({ ...series, targetCount: BACKFILL_TARGET_KLINES, silent });
    if (!success) {
      if (!silent) log.warn('! Kline availability check failed', { ...series, error });
      return unavailable;
    }

    const apiExhausted = alreadyComplete || gaps === 0;
    const minimum = apiExhausted ? TOLERATED_KLINES : REQUIRED_KLINES;
    const availability = { hasSufficient: totalInDb >= minimum, totalAvailable: totalInDb, required: REQUIRED_KLINES, apiExhausted };
    if (!silent) logAvailability(series, availability);
    return availability;
  } catch (error) {
    if (!silent) log.error('✗ Kline availability check error', { ...series, error: serializeError(error) });
    return unavailable;
  }
};
