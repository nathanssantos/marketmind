import { binanceApiCache } from '../binance/binance-api-cache';

const FIRST_RETRY_MS = 5_000;
const SECOND_RETRY_MS = 30_000;
const LAST_RETRY_MS = 120_000;
export const PROTECTION_RETRY_DELAYS_MS = [FIRST_RETRY_MS, SECOND_RETRY_MS, LAST_RETRY_MS] as const;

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
