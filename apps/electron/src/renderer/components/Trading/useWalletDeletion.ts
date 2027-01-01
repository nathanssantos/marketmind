import { useBackendWallet } from '@renderer/hooks/useBackendWallet';
import { errorMessageOf } from '@renderer/utils/errorMessage';
import { toaster } from '@renderer/utils/toaster';
import { trpcErrorCodeOf, trpcRefusalOf } from '@renderer/utils/trpcErrorCode';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

const WALLET_STILL_TRADING_CODE = 'PRECONDITION_FAILED';
const EXCHANGE_KEY_REFUSED = 'EXCHANGE_KEY_REFUSED';

interface WalletToDelete {
  id: string;
  name: string;
}

interface WalletDeletion {
  walletToDelete: WalletToDelete | null;
  requestDeletion: (wallet: WalletToDelete) => void;
  confirmDeletion: () => Promise<void>;
  closeDialog: () => void;
  isExchangeKeyRefused: boolean;
  isDeleting: boolean;
}

export const useWalletDeletion = (): WalletDeletion => {
  const { t } = useTranslation();
  const { deleteWallet, isDeleting } = useBackendWallet();
  const [walletToDelete, setWalletToDelete] = useState<WalletToDelete | null>(null);
  const [isExchangeKeyRefused, setIsExchangeKeyRefused] = useState(false);
  const isDeletionInFlight = useRef(false);

  const closeDialog = (): void => {
    setWalletToDelete(null);
    setIsExchangeKeyRefused(false);
  };

  const handleFailure = (error: unknown): void => {
    if (trpcRefusalOf(error) === EXCHANGE_KEY_REFUSED && !isExchangeKeyRefused) {
      setIsExchangeKeyRefused(true);
      return;
    }
    closeDialog();
    toaster.create(trpcErrorCodeOf(error) === WALLET_STILL_TRADING_CODE
      ? { type: 'error', title: t('trading.wallets.deleteRefusedTitle'), description: t('trading.wallets.deleteRefusedDescription') }
      : { type: 'error', title: t('trading.wallets.deleteFailed'), description: errorMessageOf(error) });
  };

  const confirmDeletion = async (): Promise<void> => {
    if (!walletToDelete || isDeletionInFlight.current) return;
    isDeletionInFlight.current = true;
    try {
      await deleteWallet({ id: walletToDelete.id, leaveExchangePositionsOpen: isExchangeKeyRefused });
      closeDialog();
    } catch (error) {
      handleFailure(error);
    } finally {
      isDeletionInFlight.current = false;
    }
  };

  return { walletToDelete, requestDeletion: setWalletToDelete, confirmDeletion, closeDialog, isExchangeKeyRefused, isDeleting };
};
