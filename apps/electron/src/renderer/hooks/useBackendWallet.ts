import { QUERY_CONFIG } from '@shared/constants';
import { useCallback } from 'react';
import type { RouterOutputs, SendMutation } from '../services/trpc';
import { trpc } from '../utils/trpc';

type WalletOutputs = RouterOutputs['wallet'];

export type BackendWallet = WalletOutputs['list'][number];

const EMPTY_WALLETS: WalletOutputs['list'] = [];

export interface BackendWallets {
  wallets: WalletOutputs['list'];
  isLoading: boolean;
  createWallet: SendMutation<'wallet', 'create'>;
  createWalletWithKeyOf: SendMutation<'wallet', 'createWithKeyOf'>;
  createPaperWallet: SendMutation<'wallet', 'createPaper'>;
  deleteWallet: SendMutation<'wallet', 'delete'>;
  syncBalance: (id: string) => Promise<WalletOutputs['syncBalance']>;
  syncTransfers: (id: string) => Promise<WalletOutputs['syncTransfers']>;
  fullResyncIncome: (id: string) => Promise<WalletOutputs['fullResyncIncome']>;
  runFullAudit: (id: string) => Promise<WalletOutputs['runFullAudit']>;
  isCreating: boolean;
  isCreatingPaper: boolean;
  isDeleting: boolean;
  isSyncing: boolean;
  isResyncingIncome: boolean;
  isRunningAudit: boolean;
}

export const useBackendWallet = (): BackendWallets => {
  const utils = trpc.useUtils();

  const { data: wallets, isLoading } = trpc.wallet.list.useQuery(undefined, {
    staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM,
  });

  const refreshWallets = (): void => {
    void utils.wallet.list.invalidate();
  };

  const refreshWalletsAndResults = (): void => {
    refreshWallets();
    void utils.analytics.getPerformance.invalidate();
    void utils.analytics.getEquityCurve.invalidate();
    void utils.analytics.getDailyPerformance.invalidate();
  };

  const createMutation = trpc.wallet.create.useMutation({ onSuccess: refreshWallets });
  const createWithKeyOfMutation = trpc.wallet.createWithKeyOf.useMutation({ onSuccess: refreshWallets });
  const createPaperMutation = trpc.wallet.createPaper.useMutation({ onSuccess: refreshWallets });
  const deleteMutation = trpc.wallet.delete.useMutation({ onSuccess: refreshWallets });
  const { mutateAsync: sendTransfersSync } = trpc.wallet.syncTransfers.useMutation({ onSuccess: refreshWallets });

  const { mutateAsync: sendBalanceSync, isPending: isSyncing } = trpc.wallet.syncBalance.useMutation({
    onSuccess: () => {
      refreshWallets();
      void utils.trading.getTradeExecutions.invalidate();
      void utils.autoTrading.getActiveExecutions.invalidate();
      void utils.futuresTrading.getPositions.invalidate();
    },
  });

  const { mutateAsync: sendIncomeResync, isPending: isResyncingIncome } = trpc.wallet.fullResyncIncome.useMutation({
    onSuccess: refreshWalletsAndResults,
  });

  const { mutateAsync: sendFullAudit, isPending: isRunningAudit } = trpc.wallet.runFullAudit.useMutation({
    onSuccess: () => {
      refreshWalletsAndResults();
      void utils.trading.getTradeExecutions.invalidate();
    },
  });

  return {
    wallets: wallets ?? EMPTY_WALLETS,
    isLoading,
    createWallet: createMutation.mutateAsync,
    createWalletWithKeyOf: createWithKeyOfMutation.mutateAsync,
    createPaperWallet: createPaperMutation.mutateAsync,
    deleteWallet: deleteMutation.mutateAsync,
    syncBalance: useCallback((id) => sendBalanceSync({ id }), [sendBalanceSync]),
    syncTransfers: useCallback((id) => sendTransfersSync({ id }), [sendTransfersSync]),
    fullResyncIncome: useCallback((id) => sendIncomeResync({ id }), [sendIncomeResync]),
    runFullAudit: useCallback((id) => sendFullAudit({ id }), [sendFullAudit]),
    isCreating: createMutation.isPending || createWithKeyOfMutation.isPending,
    isCreatingPaper: createPaperMutation.isPending,
    isDeleting: deleteMutation.isPending,
    isSyncing,
    isResyncingIncome,
    isRunningAudit,
  };
};
