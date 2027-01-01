import { INCOME_SYNC } from '../../constants/timing';
import { logger, serializeError } from '../../logging/logger';
import { getWebSocketService } from '../websocket';
import type { UserStreamContext } from './types';

const nextSyncOfWallet = new Map<string, NodeJS.Timeout>();

const storeNewIncome = async (ctx: UserStreamContext, walletId: string): Promise<number> => {
  const wallet = await ctx.getCachedWallet(walletId);
  if (!wallet) return 0;
  const { syncWalletIncome } = await import('../income-events/syncFromBinance');
  const { inserted, linked } = await syncWalletIncome(wallet);
  logger.info({ walletId, inserted, linked }, '[FuturesUserStream] Income synced after a fill');
  return inserted;
};

const syncLater = (ctx: UserStreamContext, walletId: string, { delayMs, isRetry }: { delayMs: number; isRetry: boolean }): void => {
  if (nextSyncOfWallet.has(walletId)) return;
  const sync = async (): Promise<void> => {
    nextSyncOfWallet.delete(walletId);
    try {
      const inserted = await storeNewIncome(ctx, walletId);
      if (inserted > 0) getWebSocketService()?.emitWalletUpdate(walletId, {});
      else if (!isRetry) syncLater(ctx, walletId, { delayMs: INCOME_SYNC.RETRY_AFTER_FILL_MS, isRetry: true });
    } catch (error) {
      logger.warn({ walletId, error: serializeError(error) }, '[FuturesUserStream] Income sync after a fill failed — the periodic sync covers it');
    }
  };
  nextSyncOfWallet.set(walletId, setTimeout(() => void sync(), delayMs));
};

export const scheduleIncomeSyncAfterFill = (ctx: UserStreamContext, walletId: string): void => {
  clearTimeout(nextSyncOfWallet.get(walletId));
  nextSyncOfWallet.delete(walletId);
  syncLater(ctx, walletId, { delayMs: INCOME_SYNC.DELAY_AFTER_FILL_MS, isRetry: false });
};

export const cancelIncomeSyncsAfterFill = (): void => {
  for (const timer of nextSyncOfWallet.values()) clearTimeout(timer);
  nextSyncOfWallet.clear();
};
