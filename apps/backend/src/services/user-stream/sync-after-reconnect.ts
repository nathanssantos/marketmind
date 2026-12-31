import type { Wallet } from '../../db/schema';
import { logger, serializeError } from '../../logging/logger';
import { positionSyncService } from '../position-sync/position-sync';
import type { UserStreamContext } from './types';

const syncPositions = async (wallet: Wallet): Promise<void> => {
  const { changes } = await positionSyncService.syncWallet(wallet);
  logger.info(
    {
      walletId: wallet.id,
      orphanedPositions: changes.orphanedPositions.length,
      unknownPositions: changes.unknownPositions.length,
      updatedPositions: changes.updatedPositions.length,
      balanceUpdated: changes.balanceUpdated,
    },
    '[FuturesUserStream] Post-reconnect sync completed',
  );
};

const syncOrders = async (wallet: Wallet): Promise<void> => {
  try {
    const { orderSyncService } = await import('../order-sync/order-sync');
    const result = await orderSyncService.syncWallet(wallet);
    if (!result.synced) return;
    logger.info(
      { walletId: wallet.id, orphanOrders: result.orphanOrders.length, fixedOrders: result.fixedOrders.length },
      '[FuturesUserStream] Post-reconnect order sync completed',
    );
  } catch (error) {
    logger.error({ walletId: wallet.id, error: serializeError(error) }, '[FuturesUserStream] Post-reconnect order sync failed');
  }
};

const recoverIncome = async (wallet: Wallet): Promise<void> => {
  try {
    const { syncWalletIncome } = await import('../income-events/syncFromBinance');
    const { fetched, inserted, linked } = await syncWalletIncome(wallet);
    if (inserted <= 0 && linked <= 0) return;
    logger.info({ walletId: wallet.id, fetched, inserted, linked }, '[FuturesUserStream] Post-reconnect income recovery completed');
  } catch (error) {
    logger.error({ walletId: wallet.id, error: serializeError(error) }, '[FuturesUserStream] Post-reconnect income recovery failed');
  }
};

export const syncAfterReconnect = async (ctx: UserStreamContext, walletId: string): Promise<void> => {
  try {
    ctx.invalidateWalletCache(walletId);
    const wallet = await ctx.getCachedWallet(walletId);
    if (!wallet) return;

    await syncPositions(wallet);
    await syncOrders(wallet);
    await recoverIncome(wallet);
  } catch (error) {
    logger.error({ walletId, error: serializeError(error) }, '[FuturesUserStream] Post-reconnect sync failed');
  }
};
