import { useEffect, useMemo } from 'react';
import type { ExchangeId } from '@marketmind/types';
import { useShallow } from 'zustand/react/shallow';
import { useUIStore } from '../store/uiStore';
import { useBackendWallet, type BackendWallet } from './useBackendWallet';

export interface ActiveWallet {
  activeWallet: BackendWallet | null;
  activeWalletId: string | null;
  setActiveWalletId: (id: string | null) => void;
  isIB: boolean;
  exchangeId: ExchangeId;
  wallets: BackendWallet[];
  isLoading: boolean;
}

export const useActiveWallet = (): ActiveWallet => {
  const { activeWalletId, setActiveWalletId } = useUIStore(useShallow((s) => ({
    activeWalletId: s.activeWalletId,
    setActiveWalletId: s.setActiveWalletId,
  })));

  const { wallets, isLoading } = useBackendWallet();

  const activeWallet = useMemo(
    () => wallets.find((w) => w.id === activeWalletId) ?? wallets[0] ?? null,
    [wallets, activeWalletId]
  );

  const exchangeId = (activeWallet?.exchange ?? 'BINANCE') as ExchangeId;

  useEffect(() => {
    if (!activeWalletId && wallets.length > 0 && wallets[0]) setActiveWalletId(wallets[0].id);
  }, [wallets, activeWalletId, setActiveWalletId]);

  return {
    activeWallet,
    activeWalletId,
    setActiveWalletId,
    isIB: exchangeId === 'INTERACTIVE_BROKERS',
    exchangeId,
    wallets,
    isLoading,
  };
};
