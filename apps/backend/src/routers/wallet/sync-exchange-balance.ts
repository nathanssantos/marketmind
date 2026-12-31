import { DEFAULT_CURRENCY, type FuturesAccount } from '@marketmind/types';
import { and, eq } from 'drizzle-orm';
import type { DatabaseType } from '../../db/client';
import { tradeExecutions, wallets, type Wallet } from '../../db/schema';
import { getFuturesClient, getSpotClient, type SpotAccountInfo } from '../../exchange';
import { logger } from '../../logging/logger';
import { createBinanceFuturesClient, getPositions } from '../../services/binance/binance-futures-client';
import { getWebSocketService } from '../../services/websocket';

interface AccountReading {
  currentBalance: number;
  walletBalance: number;
  debug: Record<string, string>;
}

interface SyncedBalance {
  currentBalance: string;
  totalWalletBalance: string | null;
  debug: Record<string, string>;
}

const amountOf = (text: string | undefined): number => (text ? parseFloat(text) : 0);

const describeFuturesAccount = (account: Partial<FuturesAccount>, initialBalance: string | null): AccountReading => {
  const usdtAsset: Partial<FuturesAccount['assets'][number]> = account.assets?.find(({ asset }) => asset === DEFAULT_CURRENCY) ?? {};
  return {
    currentBalance: amountOf(usdtAsset.marginBalance),
    walletBalance: amountOf(usdtAsset.walletBalance),
    debug: {
      totalWalletBalance: account.totalWalletBalance ?? '0',
      totalUnrealizedProfit: account.totalUnrealizedProfit ?? '0',
      totalMarginBalance: account.totalMarginBalance ?? '0',
      availableBalance: account.availableBalance ?? '0',
      usdtWalletBalance: usdtAsset.walletBalance ?? '0',
      usdtUnrealizedProfit: usdtAsset.unrealizedProfit ?? '0',
      usdtMarginBalance: usdtAsset.marginBalance ?? '0',
      storedInitialBalance: initialBalance ?? '0',
    },
  };
};

const describeSpotAccount = ({ balances }: Partial<SpotAccountInfo>): AccountReading => {
  const free = amountOf(balances?.find(({ asset }) => asset === DEFAULT_CURRENCY)?.free);
  return { currentBalance: free, walletBalance: free, debug: {} };
};

const readAccount = async (wallet: Wallet): Promise<AccountReading> =>
  wallet.marketType === 'FUTURES'
    ? describeFuturesAccount(await getFuturesClient(wallet).getAccountInfo(), wallet.initialBalance)
    : describeSpotAccount(await getSpotClient(wallet).getAccountInfo());

const storeLiquidationPrices = async (db: DatabaseType, wallet: Wallet): Promise<void> => {
  try {
    const exchangePositions = await getPositions(createBinanceFuturesClient(wallet));

    const openExecutions = await db
      .select({ id: tradeExecutions.id, symbol: tradeExecutions.symbol })
      .from(tradeExecutions)
      .where(
        and(
          eq(tradeExecutions.walletId, wallet.id),
          eq(tradeExecutions.status, 'open'),
          eq(tradeExecutions.marketType, 'FUTURES'),
        )
      );

    for (const { id, symbol } of openExecutions) {
      const position = exchangePositions.find((held) => held.symbol === symbol);
      if (!position) continue;
      await db
        .update(tradeExecutions)
        .set({ liquidationPrice: position.liquidationPrice })
        .where(eq(tradeExecutions.id, id));
    }
  } catch (error) {
    logger.warn({ error }, 'Failed to sync liquidation prices');
  }
};

export const syncExchangeBalance = async (db: DatabaseType, wallet: Wallet): Promise<SyncedBalance> => {
  const { currentBalance, walletBalance, debug } = await readAccount(wallet);
  const balance = {
    currentBalance: currentBalance.toString(),
    totalWalletBalance: walletBalance > 0 ? walletBalance.toString() : null,
  };

  await db
    .update(wallets)
    .set({ ...balance, updatedAt: new Date() })
    .where(eq(wallets.id, wallet.id));

  if (wallet.marketType === 'FUTURES') await storeLiquidationPrices(db, wallet);

  getWebSocketService()?.emitWalletUpdate(wallet.id, { id: wallet.id, name: wallet.name, ...balance });
  return { ...balance, debug };
};
