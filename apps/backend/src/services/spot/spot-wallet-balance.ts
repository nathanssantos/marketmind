import { DEFAULT_CURRENCY } from '@marketmind/types';
import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { wallets, type Wallet } from '../../db/schema';
import { roundToDecimals } from '../../utils/formatters';
import { guardBinanceCall } from '../binance/binance-api-cache';
import { createBinanceClient } from '../binance/binance-client';
import { withinReadLimit } from '../binance/bounded-exchange-call';
import { tellTheScreen } from '../executions/stored-execution-broadcast';

export interface CoinsOfTheAccount {
  free: number | string;
  locked: number | string;
}

export interface SpotWalletBalance {
  currentBalance: string;
  totalWalletBalance: string;
}

interface AccountBalance extends CoinsOfTheAccount {
  asset: string;
}

const NO_COINS: CoinsOfTheAccount = { free: 0, locked: 0 };

export const spotWalletBalanceOf = ({ free, locked }: CoinsOfTheAccount): SpotWalletBalance => ({
  currentBalance: roundToDecimals(Number(free)).toString(),
  totalWalletBalance: roundToDecimals(Number(free) + Number(locked)).toString(),
});

export const spotWalletBalanceIn = (balances: AccountBalance[] | undefined): SpotWalletBalance =>
  spotWalletBalanceOf(balances?.find(({ asset }) => asset === DEFAULT_CURRENCY) ?? NO_COINS);

export const storeSpotWalletBalance = async (walletId: string, balance: SpotWalletBalance): Promise<void> => {
  await db.update(wallets).set({ ...balance, updatedAt: new Date() }).where(eq(wallets.id, walletId));
  tellTheScreen(walletId, (socket) => socket.emitWalletUpdate(walletId, { ...balance }));
};

export const refreshSpotWalletBalance = async (wallet: Wallet): Promise<SpotWalletBalance> => {
  const { balances } = await withinReadLimit(guardBinanceCall(() => createBinanceClient(wallet).getAccountInformation()));
  const balance = spotWalletBalanceIn(balances);
  const isKnown = Number(wallet.currentBalance) === Number(balance.currentBalance)
    && Number(wallet.totalWalletBalance) === Number(balance.totalWalletBalance);
  if (!isKnown) await storeSpotWalletBalance(wallet.id, balance);
  return balance;
};
