import { BinanceIpBannedError } from './binance-api-cache';
import type { DataCache } from './binance-futures-data-cache';
import { logger, serializeError } from '../../logging/logger';

const FUTURES_BASE_URL = 'https://fapi.binance.com';

export type FetchFutures = (url: string) => Promise<Response>;

interface FuturesRead<Result> {
  fetchWithRetry: FetchFutures;
  path: string;
  read: (body: unknown) => Result;
  subject: string;
  context?: Record<string, unknown>;
}

interface CachedListRead<Entry> extends FuturesRead<Entry[]> {
  cache: DataCache;
  cacheKey: string;
}

export const withTimeRange = (path: string, startTime: number | undefined, endTime: number | undefined): string =>
  [path, startTime ? `startTime=${startTime}` : '', endTime ? `endTime=${endTime}` : ''].filter(Boolean).join('&');

export const readList = async <Entry>({ fetchWithRetry, path, read, subject, context }: FuturesRead<Entry[]>): Promise<Entry[] | null> => {
  try {
    const response = await fetchWithRetry(`${FUTURES_BASE_URL}${path}`);
    if (!response.ok) {
      logger.warn({ ...context, status: response.status }, `Failed to fetch ${subject}`);
      return null;
    }
    return read(await response.json());
  } catch (error) {
    if (error instanceof BinanceIpBannedError) throw error;
    logger.error({ error: serializeError(error), ...context }, `Error fetching ${subject}`);
    return null;
  }
};

export const readCachedList = async <Entry>({ cache, cacheKey, ...request }: CachedListRead<Entry>): Promise<Entry[]> => {
  const cached = cache.getFromCache(cacheKey) as Entry[] | null;
  if (cached) return cached;

  const entries = await readList(request);
  if (!entries) return [];
  cache.setCache(cacheKey, entries);
  return entries;
};

export const readOne = async <Result>({ fetchWithRetry, path, read, subject, context }: FuturesRead<Result>): Promise<Result | null> => {
  try {
    const response = await fetchWithRetry(`${FUTURES_BASE_URL}${path}`);
    return response.ok ? read(await response.json()) : null;
  } catch (error) {
    if (error instanceof BinanceIpBannedError) throw error;
    logger.error({ error: serializeError(error), ...context }, `Error fetching ${subject}`);
    return null;
  }
};
