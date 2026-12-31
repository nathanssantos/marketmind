import { useEffect, useRef, type ReactElement, type ReactNode } from 'react';
import { useAllWalletsBalanceSubscription, useWalletSubscription } from '../hooks/socket';
import { useLivePriceFeed } from './realtimeSync/useLivePriceFeed';
import { useRiskAlertNotices } from './realtimeSync/useRiskAlertNotices';
import { EVERY_SUBJECT, useScheduledRefresh } from './realtimeSync/useScheduledRefresh';
import { useStreamRecovery } from './realtimeSync/useStreamRecovery';
import { useTradeNotices } from './realtimeSync/useTradeNotices';
import { useTradingCacheSync } from './realtimeSync/useTradingCacheSync';

interface RealtimeTradingSyncProviderProps {
  walletId: string | undefined;
  allWalletIds?: readonly string[];
  showsNotices?: boolean;
  children: ReactNode;
}

const NO_WALLETS: readonly string[] = [];

export const RealtimeTradingSyncProvider = ({
  walletId,
  allWalletIds = NO_WALLETS,
  showsNotices = true,
  children,
}: RealtimeTradingSyncProviderProps): ReactElement => {
  const hasWallet = !!walletId;
  const scheduleRefresh = useScheduledRefresh(walletId);

  useLivePriceFeed(walletId);

  const subscribedWalletIdRef = useRef(walletId);
  useEffect(() => {
    const previousWalletId = subscribedWalletIdRef.current;
    subscribedWalletIdRef.current = walletId;
    if (previousWalletId && previousWalletId !== walletId) scheduleRefresh(...EVERY_SUBJECT);
  }, [walletId, scheduleRefresh]);

  useWalletSubscription(walletId);
  useAllWalletsBalanceSubscription(allWalletIds);

  useTradingCacheSync(walletId, scheduleRefresh);
  useStreamRecovery({ hasWallet, showsNotices, scheduleRefresh });
  useRiskAlertNotices(hasWallet && showsNotices);
  useTradeNotices(hasWallet && showsNotices);

  return <>{children}</>;
};
