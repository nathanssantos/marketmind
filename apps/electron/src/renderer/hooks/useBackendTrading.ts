import { QUERY_CONFIG } from '@shared/constants';
import { useMemo } from 'react';
import type { RouterOutputs, SendMutation } from '../services/trpc';
import { usePricesForSymbols } from '../store/priceStore';
import { trpc } from '../utils/trpc';
import { usePollingInterval } from './usePollingInterval';

const LONGEST_LIST = 100;

type TradeExecutions = RouterOutputs['trading']['getTradeExecutions'];

export interface BackendTrading {
  orders: RouterOutputs['trading']['getOrders'];
  tradeExecutions: TradeExecutions;
  cancelOrder: SendMutation<'trading', 'cancelOrder'>;
  closeExecution: (id: string, exitPrice: string) => Promise<RouterOutputs['trading']['closeTradeExecution']>;
}

const useTradeExecutions = (walletId: string): TradeExecutions | undefined => {
  const pollingInterval = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL);
  const { data } = trpc.trading.getTradeExecutions.useQuery(
    { walletId, symbol: undefined, limit: LONGEST_LIST },
    { enabled: !!walletId, refetchInterval: pollingInterval, staleTime: QUERY_CONFIG.STALE_TIME.FAST },
  );
  return data;
};

export const useOpenPositionPrices = (walletId: string): Record<string, number> => {
  const tradeExecutions = useTradeExecutions(walletId);
  const openPositionSymbols = useMemo(() => {
    const openExecutions = tradeExecutions?.filter(({ status }) => status === 'open' || status === 'pending') ?? [];
    return [...new Set(openExecutions.map(({ symbol }) => symbol))];
  }, [tradeExecutions]);
  return usePricesForSymbols(openPositionSymbols);
};

export const useBackendTrading = (walletId: string): BackendTrading => {
  const utils = trpc.useUtils();
  const pollingInterval = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL);
  const tradeExecutions = useTradeExecutions(walletId);

  const { data: orders } = trpc.trading.getOrders.useQuery(
    { walletId, symbol: undefined, limit: LONGEST_LIST },
    { enabled: !!walletId, refetchInterval: pollingInterval, staleTime: QUERY_CONFIG.STALE_TIME.FAST },
  );

  const cancelOrderMutation = trpc.trading.cancelOrder.useMutation({
    onSuccess: () => {
      void utils.trading.getOrders.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.wallet.list.invalidate();
    },
  });

  const closeExecutionMutation = trpc.trading.closeTradeExecution.useMutation({
    onSuccess: () => {
      void utils.trading.getTradeExecutions.invalidate();
      void utils.autoTrading.getActiveExecutions.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.analytics.getDailyPerformance.invalidate();
      void utils.wallet.list.invalidate();
    },
  });

  return {
    orders: orders ?? [],
    tradeExecutions: tradeExecutions ?? [],
    cancelOrder: cancelOrderMutation.mutateAsync,
    closeExecution: (id, exitPrice) => closeExecutionMutation.mutateAsync({ id, exitPrice }),
  };
};
