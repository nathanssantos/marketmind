import { TIME_MS } from '../../constants';
import { binanceApiCache } from '../binance/binance-api-cache';

export const PROTECTION_RETRY_DELAYS_MS = [5 * TIME_MS.SECOND, 30 * TIME_MS.SECOND, 2 * TIME_MS.MINUTE] as const;

export interface PendingProtectionRetry {
  cancel: () => void;
}

export const scheduleProtectionRetry = (retriesDone: number, retry: () => void): PendingProtectionRetry | null => {
  const delay = PROTECTION_RETRY_DELAYS_MS[retriesDone];
  if (delay === undefined) return null;

  const retryUnlessBanned = (): void => {
    const banLeftMs = binanceApiCache.getBanExpiresIn();
    if (banLeftMs > 0) {
      timer = setTimeout(retryUnlessBanned, banLeftMs);
      return;
    }
    retry();
  };

  let timer = setTimeout(retryUnlessBanned, delay);
  return { cancel: () => clearTimeout(timer) };
};
