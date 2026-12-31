import { DEFAULT_CURRENCY, type WalletCurrency } from '@marketmind/types';

interface StoredWalletAmounts {
  currency: string | null;
  currentBalance: string | null;
  totalWalletBalance: string | null;
  initialBalance: string | null;
  totalDeposits: string | null;
  totalWithdrawals: string | null;
}

export interface WalletAmounts {
  currency: WalletCurrency;
  balance: number;
  walletBalance: number;
  initialBalance: number;
  totalDeposits: number;
  totalWithdrawals: number;
}

export const walletCurrencyOf = (wallet: Pick<StoredWalletAmounts, 'currency'> | null | undefined): WalletCurrency =>
  (wallet?.currency ?? DEFAULT_CURRENCY) as WalletCurrency;

export const walletAmountsOf = (wallet: StoredWalletAmounts): WalletAmounts => ({
  currency: walletCurrencyOf(wallet),
  balance: parseFloat(wallet.currentBalance ?? '0'),
  walletBalance: parseFloat(wallet.totalWalletBalance ?? wallet.currentBalance ?? '0'),
  initialBalance: parseFloat(wallet.initialBalance ?? '0'),
  totalDeposits: parseFloat(wallet.totalDeposits ?? '0'),
  totalWithdrawals: parseFloat(wallet.totalWithdrawals ?? '0'),
});
