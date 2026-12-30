import { useMemo, type ReactElement, type ReactNode } from 'react';
import { useActiveWallet } from '../hooks/useActiveWallet';
import { OptimisticOrderOverridesProvider } from './OptimisticOrderOverridesContext';
import { RealtimeTradingSyncProvider } from './RealtimeTradingSyncContext';

export const TradingSyncProviders = ({ children }: { children: ReactNode }): ReactElement => {
  const { activeWallet, wallets } = useActiveWallet();
  const allWalletIds = useMemo(() => wallets.map((w) => w.id), [wallets]);

  return (
    <RealtimeTradingSyncProvider walletId={activeWallet?.id} allWalletIds={allWalletIds}>
      <OptimisticOrderOverridesProvider>
        {children}
      </OptimisticOrderOverridesProvider>
    </RealtimeTradingSyncProvider>
  );
};
