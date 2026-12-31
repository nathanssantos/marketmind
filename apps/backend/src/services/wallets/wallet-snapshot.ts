import type { ExchangeId, MarketType } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import type { USDMClient } from 'binance';
import type { db as dbType } from '../../db';
import { wallets, type Wallet } from '../../db/schema';
import { isPaperWallet } from '../binance/binance-client';
import { createBinanceFuturesClient, getAccountInfo } from '../binance/binance-futures-client';
import { logger, serializeError } from '../../logging/logger';
import { getWebSocketService } from '../websocket';

const BINANCE_EXCHANGE_ID: ExchangeId = 'BINANCE';

interface WalletForSnapshot {
  id: string;
  userId: string;
  totalWalletBalance?: string | null;
  currentBalance?: string | null;
}

export interface WalletSnapshot {
  totalWalletBalance: string;
  currentBalance: string;
}

/**
 * Refresh the local wallet snapshot from Binance immediately after an
 * order/position state change. Used by every live futures mutation
 * that affects margin or capital so the frontend's `wallet.list` cache
 * reflects realtime balance the moment the mutation resolves —
 * instead of waiting for the user-stream WS to catch up (typically
 * 200-500ms; sometimes seconds during a reconnect).
 *
 * Returns the updated snapshot for inline use in mutation responses
 * — frontend mutation handlers `setQueryData` from this without an
 * extra refetch. Errors are swallowed and logged: if Binance doesn't
 * answer, the user-stream's eventual update is still authoritative.
 *
 * Single home for the helper — previously inline in
 * `position-mutations.ts`, leading to N copies as more mutations
 * needed it (closePosition, closePositionAndCancelOrders,
 * reversePosition, createOrder).
 */
export const syncLiveWalletSnapshot = async (
  ctx: { db: typeof dbType },
  wallet: WalletForSnapshot,
  client: USDMClient,
): Promise<WalletSnapshot | null> => {
  try {
    const account = await getAccountInfo(client);
    const totalWalletBalance = account.totalWalletBalance;
    // currentBalance kept in sync with totalWalletBalance — both
    // fields are read by the frontend (`portfolio.walletBalance ??
    // .balance`) and tests reconcile via `totalWalletBalance` first.
    const currentBalance = totalWalletBalance;
    await ctx.db
      .update(wallets)
      .set({ totalWalletBalance, currentBalance, updatedAt: new Date() })
      .where(eq(wallets.id, wallet.id));
    return { totalWalletBalance, currentBalance };
  } catch (err) {
    logger.warn(
      { walletId: wallet.id, error: serializeError(err) },
      '[wallet-snapshot] Failed to refresh live wallet snapshot — relying on user-stream',
    );
    return null;
  }
};

export const syncAndBroadcastLiveWalletSnapshot = async (
  ctx: { db: typeof dbType },
  wallet: WalletForSnapshot,
  client: USDMClient,
): Promise<WalletSnapshot | null> => {
  const snapshot = await syncLiveWalletSnapshot(ctx, wallet, client);
  if (!snapshot) return null;
  getWebSocketService()?.emitWalletUpdate(wallet.id, { walletId: wallet.id, ...snapshot });
  return snapshot;
};

const isLiveBinanceWalletOf = (marketType: MarketType) => (wallet: Wallet): boolean =>
  !isPaperWallet(wallet)
  && wallet.marketType === marketType
  && (wallet.exchange ?? BINANCE_EXCHANGE_ID) === BINANCE_EXCHANGE_ID;

export const isLiveBinanceFuturesWallet = isLiveBinanceWalletOf('FUTURES');

export const isLiveBinanceSpotWallet = isLiveBinanceWalletOf('SPOT');

export const refreshLiveBinanceFuturesWalletBalance = async (
  ctx: { db: typeof dbType },
  wallet: Wallet,
): Promise<WalletSnapshot | null> => {
  try {
    return await syncAndBroadcastLiveWalletSnapshot(ctx, wallet, createBinanceFuturesClient(wallet));
  } catch (err) {
    logger.warn(
      { walletId: wallet.id, error: serializeError(err) },
      '[wallet-snapshot] Failed to open the exchange client for a wallet balance refresh',
    );
    return null;
  }
};
