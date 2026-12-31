import { useMemo, type ReactElement, type ReactNode } from 'react';
import { useActiveWallet } from '../hooks/useActiveWallet';
import { OptimisticOrderOverridesProvider } from './OptimisticOrderOverridesProvider';
import { RealtimeTradingSyncProvider } from './RealtimeTradingSyncContext';

interface TradingSyncProvidersProps {
  showsNotices?: boolean;
  children: ReactNode;
}

export const TradingSyncProviders = ({ showsNotices = true, children }: TradingSyncProvidersProps): ReactElement => {
  const { activeWallet, wallets } = useActiveWallet();
  const allWalletIds = useMemo(() => wallets.map((w) => w.id), [wallets]);

  return (
    <RealtimeTradingSyncProvider walletId={activeWallet?.id} allWalletIds={allWalletIds} showsNotices={showsNotices}>
      <OptimisticOrderOverridesProvider>
        {children}
      </OptimisticOrderOverridesProvider>
    </RealtimeTradingSyncProvider>
  );
};
