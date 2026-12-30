import { useMemo } from 'react';
import { QUERY_CONFIG } from '@shared/constants';
import type { RouterOutputs } from '../services/trpc';
import { usePricesForSymbols } from '../store/priceStore';
import { trpc } from '../utils/trpc';
import { usePollingInterval } from './usePollingInterval';

interface FuturesPositions {
  positions: RouterOutputs['futuresTrading']['getPositions'];
  realtimePrices: ReturnType<typeof usePricesForSymbols>;
  isLoadingPositions: boolean;
}

export const useFuturesPositions = (walletId: string): FuturesPositions => {
  const pollingInterval = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL);
  const { data: positions, isLoading: isLoadingPositions } = trpc.futuresTrading.getPositions.useQuery(
    { walletId },
    { enabled: !!walletId, refetchInterval: pollingInterval, staleTime: QUERY_CONFIG.STALE_TIME.FAST },
  );
  const symbols = useMemo(() => [...new Set((positions ?? []).map(({ symbol }) => symbol))], [positions]);
  const realtimePrices = usePricesForSymbols(symbols);

  return { positions: positions ?? [], realtimePrices, isLoadingPositions };
};
