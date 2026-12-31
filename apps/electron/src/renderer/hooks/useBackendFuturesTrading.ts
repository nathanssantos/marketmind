import type { FuturesOrderType, PositionSide } from '@marketmind/types';
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getQueryKey } from '@trpc/react-query';
import { QUERY_CONFIG } from '@shared/constants';
import { trpc } from '../utils/trpc';
import { replaceOpenExecutionsInAllCaches } from '../services/executionCacheSync';
import { removeFromOpenOrderLists } from '../services/openOrderLists';
import { usePollingInterval } from './usePollingInterval';
import { useOptimisticOrderOverrides } from '../context/OptimisticOrderOverridesContext';

export const useBackendFuturesTrading = (walletId: string, symbol?: string) => {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { blockOrderId, unblockOrderId } = useOptimisticOrderOverrides();

  const applyWalletSnapshot = (data: unknown): void => {
    if (!data || typeof data !== 'object') return;
    const snapshot = (data as { walletSnapshot?: { currentBalance: string; totalWalletBalance: string } | null }).walletSnapshot;
    const walletId = (data as { walletId?: string }).walletId;
    if (!snapshot || !walletId) return;
    const apply = (cache: unknown): unknown => {
      if (!Array.isArray(cache)) return cache;
      return (cache as { id?: string; currentBalance?: string; totalWalletBalance?: string | null }[]).map((w) =>
        w.id === walletId
          ? { ...w, currentBalance: snapshot.currentBalance, totalWalletBalance: snapshot.totalWalletBalance }
          : w,
      );
    };
    queryClient.setQueriesData({ queryKey: getQueryKey(trpc.wallet.list) }, apply);
  };

  const fanOutOpenExecutions = (
    data: {
      walletId?: string | null;
      openExecutions?: { walletId?: string | null; [k: string]: unknown }[];
    },
    options?: Parameters<typeof replaceOpenExecutionsInAllCaches>[3],
  ) => {
    if (!data.openExecutions) return;
    const wId = data.walletId ?? data.openExecutions[0]?.walletId ?? '';
    if (!wId) return;
    replaceOpenExecutionsInAllCaches(queryClient, wId, data.openExecutions as never, options);
  };
  const pollingInterval = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL);

  const { data: openOrders, isLoading: isLoadingOrders } = trpc.futuresTrading.getOpenOrders.useQuery(
    { walletId, symbol },
    { enabled: !!walletId, refetchInterval: pollingInterval, staleTime: QUERY_CONFIG.STALE_TIME.FAST }
  );

  const markPricePolling = usePollingInterval(QUERY_CONFIG.REFETCH_INTERVAL.FAST);
  const fundingRatePolling = usePollingInterval(QUERY_CONFIG.REFETCH_INTERVAL.SLOW);

  const { data: markPrice, isLoading: isLoadingMarkPrice } = trpc.futuresTrading.getMarkPrice.useQuery(
    { symbol: symbol ?? 'BTCUSDT' },
    { enabled: !!symbol, refetchInterval: markPricePolling, staleTime: QUERY_CONFIG.STALE_TIME.FAST }
  );

  const { data: fundingRate, isLoading: isLoadingFundingRate } = trpc.futuresTrading.getFundingRate.useQuery(
    { symbol: symbol ?? 'BTCUSDT' },
    { enabled: !!symbol, refetchInterval: fundingRatePolling, staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM }
  );

  const setLeverageMutation = trpc.futuresTrading.setLeverage.useMutation({
    onSuccess: () => {
      void utils.futuresTrading.getPositions.invalidate();
    },
  });

  const setMarginTypeMutation = trpc.futuresTrading.setMarginType.useMutation({
    onSuccess: () => {
      void utils.futuresTrading.getPositions.invalidate();
    },
  });

  const createOrderMutation = trpc.futuresTrading.createOrder.useMutation({
    onSuccess: (data) => {
      fanOutOpenExecutions(data);
      applyWalletSnapshot(data);
    },
    onSettled: () => {
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenDbOrderIds.invalidate();
      void utils.futuresTrading.getPositions.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.wallet.list.invalidate();
    },
  });

  const cancelOrderMutation = trpc.futuresTrading.cancelOrder.useMutation({
    onMutate: ({ orderId }) => {
      if (orderId) {
        removeFromOpenOrderLists(queryClient, String(orderId));
        blockOrderId(String(orderId));
      }
    },
    onError: (_error, { orderId }) => {
      unblockOrderId(String(orderId));
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
    },
    onSuccess: (data, { orderId }) => {
      fanOutOpenExecutions(data, { isCancelledEntry: ({ entryOrderId }) => entryOrderId === orderId });
      applyWalletSnapshot(data);
    },
    onSettled: () => {
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenDbOrderIds.invalidate();
      void utils.trading.getOrders.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.wallet.list.invalidate();
    },
  });

  const createPositionMutation = trpc.futuresTrading.createPosition.useMutation({
    onSuccess: () => {
      void utils.futuresTrading.getPositions.invalidate();
      void utils.trading.getTradeExecutions.invalidate();
      void utils.autoTrading.getActiveExecutions.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.wallet.list.invalidate();
    },
  });

  const closePositionMutation = trpc.futuresTrading.closePosition.useMutation({
    onSuccess: (data) => {
      fanOutOpenExecutions(data);
      applyWalletSnapshot(data);
    },
    onSettled: () => {
      void utils.futuresTrading.getPositions.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.analytics.getDailyPerformance.invalidate();
      void utils.wallet.list.invalidate();
    },
  });

  const reversePositionMutation = trpc.futuresTrading.reversePosition.useMutation({
    onMutate: ({ positionId }) => {
      const openOrdersCaches = queryClient.getQueriesData<{ orderId?: string | number }[]>({
        queryKey: getQueryKey(trpc.futuresTrading.getOpenOrders),
      });
      const algoCaches = queryClient.getQueriesData<{ algoId?: string | number; orderId?: string | number }[]>({
        queryKey: getQueryKey(trpc.futuresTrading.getOpenAlgoOrders),
      });
      const idsToBlock = new Set<string>();
      for (const [, rows] of openOrdersCaches) {
        if (!Array.isArray(rows)) continue;
        for (const r of rows) if (r.orderId !== undefined) idsToBlock.add(String(r.orderId));
      }
      for (const [, rows] of algoCaches) {
        if (!Array.isArray(rows)) continue;
        for (const r of rows) {
          const oid = r.algoId ?? r.orderId;
          if (oid !== undefined) idsToBlock.add(String(oid));
        }
      }
      for (const oid of idsToBlock) {
        blockOrderId(oid);
      }
      const emptyArray = (data: unknown): unknown => (Array.isArray(data) ? [] : data);
      queryClient.setQueriesData(
        { queryKey: getQueryKey(trpc.futuresTrading.getOpenOrders) },
        emptyArray,
      );
      queryClient.setQueriesData(
        { queryKey: getQueryKey(trpc.futuresTrading.getOpenAlgoOrders) },
        emptyArray,
      );
      if (positionId) {
        const closeOldPosition = (data: unknown): unknown => {
          if (!Array.isArray(data)) return data;
          return (data as { id?: string; status?: string }[]).map((p) =>
            p.id === positionId ? { ...p, status: 'closed' } : p,
          );
        };
        queryClient.setQueriesData(
          { queryKey: getQueryKey(trpc.futuresTrading.getPositions) },
          closeOldPosition,
        );
      }
    },
    onSuccess: (data) => {
      fanOutOpenExecutions(data);
      applyWalletSnapshot(data);
    },
    onSettled: () => {
      void utils.futuresTrading.getPositions.invalidate();
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
      void utils.futuresTrading.getOpenDbOrderIds.invalidate();
      void utils.trading.getOrders.invalidate();
      void utils.trading.getTradeExecutions.invalidate();
      void utils.autoTrading.getActiveExecutions.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.analytics.getDailyPerformance.invalidate();
      void utils.wallet.list.invalidate();
    },
  });

  const setLeverage = useCallback(
    async (data: { walletId: string; symbol: string; leverage: number }) => {
      return setLeverageMutation.mutateAsync(data);
    },
    [setLeverageMutation]
  );

  const setMarginType = useCallback(
    async (data: { walletId: string; symbol: string; marginType: 'ISOLATED' | 'CROSSED' }) => {
      return setMarginTypeMutation.mutateAsync(data);
    },
    [setMarginTypeMutation]
  );

  const createOrder = useCallback(
    async (data: {
      walletId: string;
      symbol: string;
      side: 'BUY' | 'SELL';
      type: FuturesOrderType;
      quantity: string;
      price?: string;
      stopPrice?: string;
      reduceOnly?: boolean;
      setupId?: string;
      setupType?: string;
      leverage?: number;
      stopLoss?: string;
      takeProfit?: string;
    }) => {
      return createOrderMutation.mutateAsync(data);
    },
    [createOrderMutation]
  );

  const cancelOrder = useCallback(
    async (data: { walletId: string; symbol: string; orderId: string; isAlgo?: boolean }) => {
      return cancelOrderMutation.mutateAsync(data);
    },
    [cancelOrderMutation]
  );

  const createPosition = useCallback(
    async (data: {
      walletId: string;
      symbol: string;
      side: PositionSide;
      entryPrice: string;
      entryQty: string;
      stopLoss?: string;
      takeProfit?: string;
      setupId?: string;
      leverage?: number;
    }) => {
      return createPositionMutation.mutateAsync(data);
    },
    [createPositionMutation]
  );

  const closePosition = useCallback(
    async (data: { walletId: string; symbol: string; positionId?: string }) => {
      return closePositionMutation.mutateAsync(data);
    },
    [closePositionMutation]
  );

  const cancelAllOrdersMutation = trpc.futuresTrading.cancelAllOrders.useMutation({
    onMutate: () => {
      const openOrdersCaches = queryClient.getQueriesData<{ orderId?: string | number }[]>({
        queryKey: getQueryKey(trpc.futuresTrading.getOpenOrders),
      });
      const algoCaches = queryClient.getQueriesData<{ algoId?: string | number; orderId?: string | number }[]>({
        queryKey: getQueryKey(trpc.futuresTrading.getOpenAlgoOrders),
      });
      const idsToBlock = new Set<string>();
      for (const [, rows] of openOrdersCaches) {
        if (!Array.isArray(rows)) continue;
        for (const r of rows) if (r.orderId !== undefined) idsToBlock.add(String(r.orderId));
      }
      for (const [, rows] of algoCaches) {
        if (!Array.isArray(rows)) continue;
        for (const r of rows) {
          const oid = r.algoId ?? r.orderId;
          if (oid !== undefined) idsToBlock.add(String(oid));
        }
      }
      for (const oid of idsToBlock) {
        blockOrderId(oid);
      }
      const emptyArray = (data: unknown): unknown => (Array.isArray(data) ? [] : data);
      queryClient.setQueriesData(
        { queryKey: getQueryKey(trpc.futuresTrading.getOpenOrders) },
        emptyArray,
      );
      queryClient.setQueriesData(
        { queryKey: getQueryKey(trpc.futuresTrading.getOpenAlgoOrders) },
        emptyArray,
      );
      return { hiddenIds: idsToBlock, hiddenLists: [...openOrdersCaches, ...algoCaches] };
    },
    onSettled: (answer, _error, _request, hidden) => {
      const everyHiddenId = [...(hidden?.hiddenIds ?? [])];
      const cancelledIds = new Set<string>(answer && ('cancelledOrderIds' in answer ? answer.cancelledOrderIds : everyHiddenId));
      const isStillOpen = (row: { algoId?: string | number; orderId?: string | number }): boolean =>
        !cancelledIds.has(String(row.algoId ?? row.orderId));
      for (const [queryKey, rows] of hidden?.hiddenLists ?? []) {
        if (Array.isArray(rows)) queryClient.setQueryData(queryKey, rows.filter(isStillOpen));
      }
      for (const orderId of everyHiddenId) if (!cancelledIds.has(orderId)) unblockOrderId(orderId);
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
      void utils.trading.getOrders.invalidate();
      void utils.trading.getTradeExecutions.invalidate();
      void utils.autoTrading.getActiveExecutions.invalidate();
    },
  });

  const closePositionAndCancelOrdersMutation = trpc.futuresTrading.closePositionAndCancelOrders.useMutation({
    onSuccess: (data) => {
      fanOutOpenExecutions(data);
      applyWalletSnapshot(data);
    },
    onSettled: () => {
      void utils.futuresTrading.getPositions.invalidate();
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.trading.getTradeExecutions.invalidate();
      void utils.autoTrading.getActiveExecutions.invalidate();
      void utils.analytics.getPerformance.invalidate();
      void utils.analytics.getDailyPerformance.invalidate();
      void utils.wallet.list.invalidate();
    },
  });

  const reversePosition = useCallback(
    async (data: { walletId: string; symbol: string; positionId?: string }) => {
      return reversePositionMutation.mutateAsync(data);
    },
    [reversePositionMutation]
  );

  const cancelAllOrders = useCallback(
    async (data: { walletId: string; symbol: string }) => {
      return cancelAllOrdersMutation.mutateAsync(data);
    },
    [cancelAllOrdersMutation]
  );

  const closePositionAndCancelOrders = useCallback(
    async (data: { walletId: string; symbol: string; positionId?: string }) => {
      return closePositionAndCancelOrdersMutation.mutateAsync(data);
    },
    [closePositionAndCancelOrdersMutation]
  );

  return {
    openOrders: openOrders ?? [],
    markPrice,
    fundingRate,
    isLoadingOrders,
    isLoadingMarkPrice,
    isLoadingFundingRate,
    setLeverage,
    setMarginType,
    createOrder,
    cancelOrder,
    createPosition,
    closePosition,
    reversePosition,
    cancelAllOrders,
    closePositionAndCancelOrders,
    isSettingLeverage: setLeverageMutation.isPending,
    isSettingMarginType: setMarginTypeMutation.isPending,
    isCreatingOrder: createOrderMutation.isPending,
    isCancelingOrder: cancelOrderMutation.isPending,
    isCreatingPosition: createPositionMutation.isPending,
    isClosingPosition: closePositionMutation.isPending,
    isReversingPosition: reversePositionMutation.isPending,
    isCancellingAllOrders: cancelAllOrdersMutation.isPending,
    isClosingPositionAndCancellingOrders: closePositionAndCancelOrdersMutation.isPending,
    setLeverageError: setLeverageMutation.error,
    setMarginTypeError: setMarginTypeMutation.error,
    createOrderError: createOrderMutation.error,
    cancelOrderError: cancelOrderMutation.error,
    createPositionError: createPositionMutation.error,
    closePositionError: closePositionMutation.error,
    reversePositionError: reversePositionMutation.error,
    cancelAllOrdersError: cancelAllOrdersMutation.error,
    closePositionAndCancelOrdersError: closePositionAndCancelOrdersMutation.error,
  };
};
