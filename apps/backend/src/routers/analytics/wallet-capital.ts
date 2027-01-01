import type { Wallet } from '../../db/schema';

export interface WalletCapital {
  initialBalance: number;
  totalDeposits: number;
  totalWithdrawals: number;
}

export const readCapital = (wallet: Pick<Wallet, 'initialBalance' | 'totalDeposits' | 'totalWithdrawals'> | null): WalletCapital => ({
  initialBalance: parseFloat(wallet?.initialBalance ?? '0'),
  totalDeposits: parseFloat(wallet?.totalDeposits ?? '0'),
  totalWithdrawals: parseFloat(wallet?.totalWithdrawals ?? '0'),
});

export const capitalOf = (wallet: Wallet | null): number => {
  const { initialBalance, totalDeposits, totalWithdrawals } = readCapital(wallet);
  return initialBalance + totalDeposits - totalWithdrawals;
};
