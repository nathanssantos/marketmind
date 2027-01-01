import type { QueryClient, QueryKey } from '@tanstack/react-query';

const WALLET_LIST_KEY: QueryKey = [['wallet', 'list']];

interface WalletSnapshotAnswer {
  walletId?: string | null;
  walletSnapshot?: { currentBalance: string; totalWalletBalance: string } | null;
}

interface WalletBalances {
  id?: string;
  currentBalance?: string | null;
  totalWalletBalance?: string | null;
}

export const applyWalletSnapshot = (qc: QueryClient, { walletId, walletSnapshot }: WalletSnapshotAnswer): void => {
  if (!walletSnapshot || !walletId) return;
  const { currentBalance, totalWalletBalance } = walletSnapshot;
  qc.setQueriesData<WalletBalances[]>({ queryKey: WALLET_LIST_KEY }, (wallets) =>
    (Array.isArray(wallets)
      ? wallets.map((wallet) => (wallet.id === walletId ? { ...wallet, currentBalance, totalWalletBalance } : wallet))
      : wallets));
};
