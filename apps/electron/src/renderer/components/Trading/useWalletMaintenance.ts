import { useBackendWallet } from '@renderer/hooks/useBackendWallet';
import { errorMessageOf } from '@renderer/utils/errorMessage';
import { toaster } from '@renderer/utils/toaster';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

interface WalletMaintenance {
  isBusy: (walletId: string) => boolean;
  syncWallet: (walletId: string) => Promise<void>;
  backfillHistory: (walletId: string) => Promise<void>;
  runAudit: (walletId: string) => Promise<void>;
}

const showFailure = (title: string, error: unknown): void => {
  toaster.create({ type: 'error', title, description: errorMessageOf(error) });
};

export const useWalletMaintenance = (): WalletMaintenance => {
  const { t } = useTranslation();
  const {
    syncBalance,
    syncTransfers,
    fullResyncIncome,
    runFullAudit,
    isSyncing,
    isResyncingIncome,
    isRunningAudit,
  } = useBackendWallet();
  const [busyWalletId, setBusyWalletId] = useState<string | null>(null);

  const syncWallet = async (id: string): Promise<void> => {
    setBusyWalletId(id);
    const [balance, transfers] = await Promise.allSettled([syncBalance(id), syncTransfers(id)]);
    setBusyWalletId(null);

    if (balance.status === 'rejected') showFailure(t('trading.wallets.syncFailed'), balance.reason);
    else if (transfers.status === 'rejected') showFailure(t('trading.wallets.syncTransfersFailed'), transfers.reason);
  };

  const backfillHistory = async (id: string): Promise<void> => {
    setBusyWalletId(id);
    let failureTitle = t('trading.wallets.backfillFailed');
    try {
      await fullResyncIncome(id);
      failureTitle = t('trading.wallets.syncFailed');
      await syncBalance(id);
    } catch (error) {
      showFailure(failureTitle, error);
    } finally {
      setBusyWalletId(null);
    }
  };

  const runAudit = async (id: string): Promise<void> => {
    setBusyWalletId(id);
    try {
      const { success, incomeInserted, auditFixed } = await runFullAudit(id);
      toaster.create(success
        ? { type: 'success', title: t('trading.wallets.auditDone', { inserted: incomeInserted, fixed: auditFixed }) }
        : { type: 'error', title: t('trading.wallets.auditFailed') });
    } catch (error) {
      showFailure(t('trading.wallets.auditFailed'), error);
    } finally {
      setBusyWalletId(null);
    }
  };

  return {
    isBusy: (walletId) => busyWalletId === walletId || isSyncing || isResyncingIncome || isRunningAudit,
    syncWallet,
    backfillHistory,
    runAudit,
  };
};
