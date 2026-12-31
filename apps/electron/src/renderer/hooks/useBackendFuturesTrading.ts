import { useQueryClient } from '@tanstack/react-query';
import { getQueryKey } from '@trpc/react-query';
import { QUERY_CONFIG } from '@shared/constants';
import { useOptimisticOrderOverrides } from '../context/OptimisticOrderOverridesContext';
import { applyOpenExecutionsAnswer } from '../services/executionCacheSync';
import { emptyOpenOrderLists, removeFromOpenOrderLists, restoreOrdersStillOpen } from '../services/openOrderLists';
import type { SendMutation } from '../services/trpc';
import { applyWalletSnapshot } from '../services/walletSnapshotCache';
import { trpc } from '../utils/trpc';
import { usePollingInterval } from './usePollingInterval';

export interface BackendFuturesTrading {
  cancelOrder: SendMutation<'futuresTrading', 'cancelOrder'>;
  reversePosition: SendMutation<'futuresTrading', 'reversePosition'>;
  cancelAllOrders: SendMutation<'futuresTrading', 'cancelAllOrders'>;
  closePositionAndCancelOrders: SendMutation<'futuresTrading', 'closePositionAndCancelOrders'>;
  isReversingPosition: boolean;
  isCancellingAllOrders: boolean;
  isClosingPositionAndCancellingOrders: boolean;
}

export const useBackendFuturesTrading = (walletId: string, symbol?: string): BackendFuturesTrading => {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { blockOrderId, unblockOrderId } = useOptimisticOrderOverrides();
  const pollingInterval = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL);

  trpc.futuresTrading.getOpenOrders.useQuery(
    { walletId, symbol },
    { enabled: !!walletId, refetchInterval: pollingInterval, staleTime: QUERY_CONFIG.STALE_TIME.FAST },
  );

  const applyAnswer = (
    data: Parameters<typeof applyOpenExecutionsAnswer>[1] & Parameters<typeof applyWalletSnapshot>[1],
    options?: Parameters<typeof applyOpenExecutionsAnswer>[2],
  ): void => {
    applyOpenExecutionsAnswer(queryClient, data, options);
    applyWalletSnapshot(queryClient, data);
  };

  const refreshExecutions = (): void => {
    void utils.trading.getTradeExecutions.invalidate();
    void utils.autoTrading.getActiveExecutions.invalidate();
  };

  const refreshResults = (): void => {
    void utils.analytics.getPerformance.invalidate();
    void utils.analytics.getDailyPerformance.invalidate();
    void utils.wallet.list.invalidate();
  };

  const cancelOrderMutation = trpc.futuresTrading.cancelOrder.useMutation({
    onMutate: ({ orderId }) => {
      if (!orderId) return;
      removeFromOpenOrderLists(queryClient, orderId);
      blockOrderId(orderId);
    },
    onError: (_error, { orderId }) => {
      unblockOrderId(orderId);
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
    },
    onSuccess: (data, { orderId }) => applyAnswer(data, { isCancelledEntry: ({ entryOrderId }) => entryOrderId === orderId }),
    onSettled: () => {
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenDbOrderIds.invalidate();
      void utils.trading.getOrders.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.wallet.list.invalidate();
    },
  });

  const hideOpenOrders = (symbolOfTheOrders: string): ReturnType<typeof emptyOpenOrderLists> => {
    const emptied = emptyOpenOrderLists(queryClient, symbolOfTheOrders);
    emptied.orderIds.forEach(blockOrderId);
    return emptied;
  };

  const reversePositionMutation = trpc.futuresTrading.reversePosition.useMutation({
    onMutate: ({ positionId, symbol: reversedSymbol }) => {
      hideOpenOrders(reversedSymbol);
      if (!positionId) return;
      queryClient.setQueriesData<{ id?: string; status?: string }[]>(
        { queryKey: getQueryKey(trpc.futuresTrading.getPositions) },
        (positions) => positions?.map((position) =>
          (position.id === positionId ? { ...position, status: 'closed' } : position)),
      );
    },
    onSuccess: (data) => applyAnswer(data),
    onSettled: () => {
      void utils.futuresTrading.getPositions.invalidate();
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
      void utils.futuresTrading.getOpenDbOrderIds.invalidate();
      void utils.trading.getOrders.invalidate();
      refreshExecutions();
      refreshResults();
    },
  });

  const cancelAllOrdersMutation = trpc.futuresTrading.cancelAllOrders.useMutation({
    onMutate: ({ symbol: cancelledSymbol }) => hideOpenOrders(cancelledSymbol),
    onSettled: (answer, _error, _request, hidden) => {
      const hiddenIds = [...(hidden?.orderIds ?? [])];
      const cancelledIds = new Set<string>(answer && ('cancelledOrderIds' in answer ? answer.cancelledOrderIds : hiddenIds));
      restoreOrdersStillOpen(queryClient, hidden?.lists ?? [], cancelledIds);
      hiddenIds.filter((orderId) => !cancelledIds.has(orderId)).forEach(unblockOrderId);
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
      void utils.trading.getOrders.invalidate();
      refreshExecutions();
    },
  });

  const closePositionAndCancelOrdersMutation = trpc.futuresTrading.closePositionAndCancelOrders.useMutation({
    onSuccess: (data) => applyAnswer(data),
    onSettled: () => {
      void utils.futuresTrading.getPositions.invalidate();
      void utils.futuresTrading.getOpenOrders.invalidate();
      refreshExecutions();
      refreshResults();
    },
  });

  return {
    cancelOrder: cancelOrderMutation.mutateAsync,
    reversePosition: reversePositionMutation.mutateAsync,
    cancelAllOrders: cancelAllOrdersMutation.mutateAsync,
    closePositionAndCancelOrders: closePositionAndCancelOrdersMutation.mutateAsync,
    isReversingPosition: reversePositionMutation.isPending,
    isCancellingAllOrders: cancelAllOrdersMutation.isPending,
    isClosingPositionAndCancellingOrders: closePositionAndCancelOrdersMutation.isPending,
  };
};
