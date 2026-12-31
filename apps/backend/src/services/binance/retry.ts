import { AUTO_TRADING_RETRY } from '../../constants';
import { binanceApiCache, binanceRateLimiter, BinanceIpBannedError } from './binance-api-cache';
import { binanceErrorCode, binanceErrorText } from './binance-errors';
import { logger } from '../../logging/logger';

export interface RetryOptions {
  maxRetries: number;
  initialDelayMs: number;
  maxDelayMs?: number;
  backoffMultiplier?: number;
  retryableErrors?: string[];
  nonRetryableErrors?: string[];
  onRetry?: (attempt: number, error: Error, delayMs: number) => void;
  timeoutMs?: number;
}

const DEFAULT_OPTIONS: Required<Omit<RetryOptions, 'onRetry' | 'retryableErrors' | 'nonRetryableErrors' | 'timeoutMs'>> = {
  maxRetries: AUTO_TRADING_RETRY.MAX_RETRIES,
  initialDelayMs: AUTO_TRADING_RETRY.INITIAL_DELAY_MS,
  maxDelayMs: AUTO_TRADING_RETRY.MAX_DELAY_MS,
  backoffMultiplier: AUTO_TRADING_RETRY.BACKOFF_MULTIPLIER,
};

const BINANCE_RETRYABLE_ERRORS = [
  '-1001',
  '-1015',
  '-1021',
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'socket hang up',
  'network error',
  'timeout',
  'Service Unavailable',
  'Bad Gateway',
];

const BINANCE_NON_RETRYABLE_ERRORS = [
  '-1003',
  '-2010',
  '-2011',
  '-2014',
  '-2015',
  '-1121',
  '-1100',
  '-1102',
  '-1104',
  '-4003',
  '-4015',
  '-4016',
  'banned',
  'Too Many Requests',
  'Insufficient balance',
  'Order would immediately trigger',
  'Invalid symbol',
  'Invalid quantity',
  'Invalid price',
];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const isRetryableError = (
  error: Error,
  retryablePatterns: string[] = BINANCE_RETRYABLE_ERRORS,
  nonRetryablePatterns: string[] = BINANCE_NON_RETRYABLE_ERRORS
): boolean => {
  if (error instanceof BinanceIpBannedError) return false;

  const cause = 'cause' in error ? String(error.cause) : '';
  const code = binanceErrorCode(error);
  const codeStr = code !== undefined ? String(code) : '';
  const errorString = `${error.message} ${cause} ${codeStr} ${binanceErrorText(error)}`;

  if (binanceApiCache.checkAndSetBan(errorString)) return false;

  for (const pattern of nonRetryablePatterns) {
    if (errorString.includes(pattern)) return false;
  }

  for (const pattern of retryablePatterns) {
    if (errorString.includes(pattern)) return true;
  }

  if (error.name === 'AbortError') return true;
  if (errorString.includes('fetch failed')) return true;

  return false;
};

const toError = (error: unknown): Error =>
  error instanceof Error ? error : new Error(String(error), { cause: error });

const isWorthRetrying = (attempt: number, error: Error, options: Partial<RetryOptions>, maxRetries: number): boolean => {
  if (attempt > maxRetries) {
    logger.error({ attempt, maxRetries, error: error.message }, 'Max retries exceeded');
    return false;
  }
  if (isRetryableError(error, options.retryableErrors, options.nonRetryableErrors)) return true;

  logger.trace({ attempt, error: error.message }, 'Non-retryable error, failing immediately');
  return false;
};

export const withRetry = async <T>(
  fn: () => Promise<T>,
  options: Partial<RetryOptions> = {}
): Promise<T> => {
  const {
    maxRetries = DEFAULT_OPTIONS.maxRetries,
    initialDelayMs = DEFAULT_OPTIONS.initialDelayMs,
    maxDelayMs = DEFAULT_OPTIONS.maxDelayMs,
    backoffMultiplier = DEFAULT_OPTIONS.backoffMultiplier,
    onRetry,
  } = options;

  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (failure) {
      const error = toError(failure);
      if (!isWorthRetrying(attempt, error, options, maxRetries)) throw error;

      const delayMs = Math.min(initialDelayMs * Math.pow(backoffMultiplier, attempt - 1), maxDelayMs);
      if (onRetry) onRetry(attempt, error, delayMs);
      else logger.warn({ attempt, maxRetries, delayMs, error: error.message }, 'Retryable error, waiting before retry');

      await sleep(delayMs);
    }
  }
};

export type RetryResult<T> =
  | { success: true; result: T }
  | { success: false; lastError: Error };

export const withRetrySafe = async <T>(
  fn: () => Promise<T>,
  options: Partial<RetryOptions> = {}
): Promise<RetryResult<T>> => {
  try {
    const result = await withRetry(fn, options);
    return { success: true, result };
  } catch (error) {
    return {
      success: false,
      lastError: toError(error),
    };
  }
};

const BINANCE_DOMAIN = 'binance.com';
const IP_BANNED_STATUS = 418;
const TOO_MANY_REQUESTS_STATUS = 429;
const REFUSED_FOR_RATE_STATUSES = new Set([IP_BANNED_STATUS, TOO_MANY_REQUESTS_STATUS]);
const FIRST_SERVER_ERROR_STATUS = 500;

const isBinanceUrl = (url: string): boolean => {
  if (!URL.canParse(url)) return false;
  const { hostname } = new URL(url);
  return hostname === BINANCE_DOMAIN || hostname.endsWith(`.${BINANCE_DOMAIN}`);
};

export const withRetryFetch = async (
  url: string,
  fetchOptions: RequestInit = {},
  retryOptions: Partial<RetryOptions> = {}
): Promise<Response> => {
  if (isBinanceUrl(url)) {
    if (binanceApiCache.isBanned()) {
      const waitSeconds = Math.ceil(binanceApiCache.getBanExpiresIn() / 1000);
      throw new BinanceIpBannedError(waitSeconds);
    }
    await binanceRateLimiter.acquireSlot();
  }

  const timeoutMs = retryOptions.timeoutMs ?? AUTO_TRADING_RETRY.FETCH_TIMEOUT_MS;

  return withRetry(async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...fetchOptions,
        signal: controller.signal,
      });

      if (REFUSED_FOR_RATE_STATUSES.has(response.status)) {
        const body = await response.text();
        binanceApiCache.checkAndSetBan(body);
        const waitSeconds = Math.ceil(binanceApiCache.getBanExpiresIn() / 1000);
        throw new BinanceIpBannedError(waitSeconds);
      }

      if (response.status >= FIRST_SERVER_ERROR_STATUS) {
        throw new Error(`Server error: ${response.status} ${response.statusText}`);
      }

      return response;
    } finally {
      clearTimeout(timeout);
    }
  }, retryOptions);
};

export { BINANCE_NON_RETRYABLE_ERRORS, BINANCE_RETRYABLE_ERRORS };

