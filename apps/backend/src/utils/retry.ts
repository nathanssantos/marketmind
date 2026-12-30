import { AUTO_TRADING_RETRY } from '../constants';
import { binanceApiCache, binanceRateLimiter, BinanceIpBannedError } from '../services/binance-api-cache';
import { binanceErrorCode, binanceErrorText } from '../services/binance-errors';
import { logger } from '../services/logger';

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

  // Build the searchable string from every shape Binance uses: the
  // Error message + cause (original case, for mixed-case patterns like
  // "Service Unavailable"), the numeric code stringified (so '-2011' etc.
  // match even when the SDK only sets {code} and no message text), and
  // the shared lowercased text extractor (msg / body.msg / nested cause).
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

export const withRetry = async <T>(
  fn: () => Promise<T>,
  options: Partial<RetryOptions> = {}
): Promise<T> => {
  const config = { ...DEFAULT_OPTIONS, ...options };
  const { maxRetries, initialDelayMs, maxDelayMs, backoffMultiplier, onRetry } = config;
  const retryablePatterns = options.retryableErrors ?? BINANCE_RETRYABLE_ERRORS;
  const nonRetryablePatterns = options.nonRetryableErrors ?? BINANCE_NON_RETRYABLE_ERRORS;

  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error), { cause: error });

      if (attempt > maxRetries) {
        logger.error({
          attempt,
          maxRetries,
          error: lastError.message,
        }, 'Max retries exceeded');
        throw lastError;
      }

      if (!isRetryableError(lastError, retryablePatterns, nonRetryablePatterns)) {
        logger.trace({
          attempt,
          error: lastError.message,
        }, 'Non-retryable error, failing immediately');
        throw lastError;
      }

      const delayMs = Math.min(
        initialDelayMs * Math.pow(backoffMultiplier, attempt - 1),
        maxDelayMs
      );

      if (onRetry) {
        onRetry(attempt, lastError, delayMs);
      } else {
        logger.warn({
          attempt,
          maxRetries,
          delayMs,
          error: lastError.message,
        }, 'Retryable error, waiting before retry');
      }

      await sleep(delayMs);
    }
  }

  throw lastError ?? new Error('Retry failed with unknown error');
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
      lastError: error instanceof Error ? error : new Error(String(error), { cause: error }),
    };
  }
};

const BINANCE_DOMAIN = 'binance.com';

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

      if (response.status === 418 || response.status === 429) {
        const body = await response.text();
        binanceApiCache.checkAndSetBan(body);
        const waitSeconds = Math.ceil(binanceApiCache.getBanExpiresIn() / 1000);
        throw new BinanceIpBannedError(waitSeconds);
      }

      if (!response.ok && response.status >= 500) {
        throw new Error(`Server error: ${response.status} ${response.statusText}`);
      }

      return response;
    } finally {
      clearTimeout(timeout);
    }
  }, retryOptions);
};

export { BINANCE_NON_RETRYABLE_ERRORS, BINANCE_RETRYABLE_ERRORS };

