import type { FuturesOrderType, PositionSide } from '@marketmind/types';
import { useCallback, useMemo } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getQueryKey } from '@trpc/react-query';
import { QUERY_CONFIG } from '@shared/constants';
import { trpc } from '../utils/trpc';
import { usePricesForSymbols } from '../store/priceStore';
import { replaceOpenExecutionsInAllCaches } from '../services/executionCacheSync';
import { usePollingInterval } from './usePollingInterval';
import { useOptimisticOrderOverrides } from '../context/OptimisticOrderOverridesContext';

export const useBackendFuturesTrading = (walletId: string, symbol?: string) => {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { blockOrderId, unblockOrderId } = useOptimisticOrderOverrides();

  // Optimistic-remove helper: drops an orderId from every variant of
  // futuresTrading.getOpenOrders / getOpenAlgoOrders cache so the
  // chart's pending-order line vanishes the instant the user clicks
  // Cancel — without waiting for the 200–500ms refetch round-trip
  // after the cancel ACKs on Binance. Without this the cancelled
  // order's price line lingers visibly on the chart.
  const dropOrderFromCaches = (orderIdToRemove: string) => {
    const removeFn = (data: unknown): unknown => {
      if (!Array.isArray(data)) return data;
      return (data as Array<{ orderId?: string | number; id?: string }>).filter(
        (o) => String(o.orderId ?? o.id) !== orderIdToRemove,
      );
    };
    queryClient.setQueriesData(
      { queryKey: getQueryKey(trpc.futuresTrading.getOpenOrders) },
      removeFn,
    );
    queryClient.setQueriesData(
      { queryKey: getQueryKey(trpc.futuresTrading.getOpenAlgoOrders) },
      removeFn,
    );
  };

  // Apply a server-returned wallet snapshot directly to wallet.list
  // cache. Used by every position mutation that returns a fresh
  // balance — the `setQueryData` propagates immediately, before
  // any refetch, so `useOrderQuantity`'s sizing math reflects the
  // new capital on the very next click.
  const applyWalletSnapshot = (data: unknown): void => {
    if (!data || typeof data !== 'object') return;
    const snapshot = (data as { walletSnapshot?: { currentBalance: string; totalWalletBalance: string } | null }).walletSnapshot;
    const walletId = (data as { walletId?: string }).walletId;
    if (!snapshot || !walletId) return;
    const apply = (cache: unknown): unknown => {
      if (!Array.isArray(cache)) return cache;
      return (cache as Array<{ id?: string; currentBalance?: string; totalWalletBalance?: string | null }>).map((w) =>
        w.id === walletId
          ? { ...w, currentBalance: snapshot.currentBalance, totalWalletBalance: snapshot.totalWalletBalance }
          : w,
      );
    };
    queryClient.setQueriesData({ queryKey: getQueryKey(trpc.wallet.list) }, apply);
  };

  // Fans out the authoritative open-executions snapshot across both
  // execution-cache procedures (chart's autoTrading.getActiveExecutions
  // included) for every input variant — see executionCacheSync.ts.
  const fanOutOpenExecutions = (
    data: {
      walletId?: string | null;
      openExecutions?: Array<{ walletId?: string | null; [k: string]: unknown }>;
    },
    options?: Parameters<typeof replaceOpenExecutionsInAllCaches>[3],
  ) => {
    if (!data.openExecutions) return;
    const wId = data.walletId ?? data.openExecutions[0]?.walletId ?? '';
    if (!wId) return;
    replaceOpenExecutionsInAllCaches(queryClient, wId, data.openExecutions as never, options);
  };
  const pollingInterval = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL);

  const { data: positions, isLoading: isLoadingPositions } = trpc.futuresTrading.getPositions.useQuery(
    { walletId },
    { enabled: !!walletId, refetchInterval: pollingInterval, staleTime: QUERY_CONFIG.STALE_TIME.FAST }
  );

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

  const openPositionSymbols = useMemo(() => {
    if (!positions || !Array.isArray(positions)) return [];
    const symbols = positions.map((p) => {
      if ('symbol' in p && typeof p.symbol === 'string') return p.symbol;
      return null;
    }).filter((s): s is string => s !== null);
    return [...new Set(symbols)];
  }, [positions]);

  const realtimePrices = usePricesForSymbols(openPositionSymbols);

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
      // Fan-out covers both trading.getTradeExecutions AND
      // autoTrading.getActiveExecutions across every input variant —
      // sibling charts at other timeframes update in the same render
      // frame as the click.
      fanOutOpenExecutions(data);
      // Wallet/margin shifted with the order — apply the server-returned
      // snapshot to wallet.list immediately so the size sizer is
      // correct on the very next click.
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
        dropOrderFromCaches(String(orderId));
        // Block-list the orderId so refetches during the cancel ack
        // window can't re-surface the order via useOrphanOrders.
        // Auto-cleanup effect in useChartTradingData unblocks when
        // Binance stops listing the order; 30s safety TTL backstops
        // a hung cancel.
        blockOrderId(String(orderId));
        setTimeout(() => unblockOrderId(String(orderId)), 30_000);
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
      // Same trick as cancelAllOrders: a reverse always cancels every
      // pending entry/SL/TP for the symbol, so wipe the open-orders
      // caches the moment the user confirms. This kills the lingering
      // order lines on the chart in the same render frame as the click,
      // instead of waiting for the 200–500ms refetch round-trip.
      // Block-list every orderId in cache so a refetch during the
      // Binance cancel ack window can't re-surface any of them.
      const openOrdersCaches = queryClient.getQueriesData<Array<{ orderId?: string | number }>>({
        queryKey: getQueryKey(trpc.futuresTrading.getOpenOrders),
      });
      const algoCaches = queryClient.getQueriesData<Array<{ algoId?: string | number; orderId?: string | number }>>({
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
        setTimeout(() => unblockOrderId(oid), 30_000);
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
      // Optimistically mark the source position as 'closed' so the
      // FuturesPositionsPanel hides the old card immediately. The
      // refetched server state below will reconcile with the new
      // flipped position once Binance / the DB confirm.
      if (positionId) {
        const closeOldPosition = (data: unknown): unknown => {
          if (!Array.isArray(data)) return data;
          return (data as Array<{ id?: string; status?: string }>).map((p) =>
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
      // Use the wallet snapshot returned by the mutation to update
      // `wallet.list` IMMEDIATELY — no waiting for the round-trip. The
      // backend now refreshes from Binance (live) or computes from
      // realized PnL (paper) inside the mutation and includes the new
      // balance in the response. This drives `useOrderQuantity`'s
      // max-position-size math, so panel sizing is correct on the
      // very next click.
      applyWalletSnapshot(data);
    },
    // onSettled fires for BOTH success and error. The reverse open
    // can fail AFTER the close already filled (insufficient margin
    // post-loss is the textbook case) — at that point the wallet
    // balance HAS changed even though the mutation rejected. Without
    // this fallback the frontend's wallet.list stays at the pre-close
    // balance until the user-stream event arrives, leaving the user
    // sizing the next click against a phantom capital number. Same
    // logic for positions: the close fired even if the open didn't,
    // so the position list needs a refresh either way.
    onSettled: () => {
      // A reverse touches every cache that close + cancelAll + create
      // would touch combined. Invalidate the union so nothing lags:
      //   positions:        old closed, new opened
      //   openOrders / Algo / DbOrderIds: cancelled (handled optimistically in onMutate)
      //   trading.getOrders: order rows transitioned to CANCELED (paper)
      //   trading.getTradeExecutions / autoTrading.getActiveExecutions: handled by fanOut on success
      //   analytics.getPerformance + getDailyPerformance: realized PnL hits the books
      //   wallet.list: paper currentBalance shifts; live margin/balance shift too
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
      // User-initiated "cancel all" — wipe both open-order caches
      // immediately so all pending entry / SL / TP lines vanish from
      // the chart in the same render frame as the click. Refetches
      // below confirm with Binance.
      // Also block-list every orderId/algoId we know about, so a
      // refetch during the Binance cancel ack window can't re-surface
      // any of them (eventually-consistent listings).
      const openOrdersCaches = queryClient.getQueriesData<Array<{ orderId?: string | number }>>({
        queryKey: getQueryKey(trpc.futuresTrading.getOpenOrders),
      });
      const algoCaches = queryClient.getQueriesData<Array<{ algoId?: string | number; orderId?: string | number }>>({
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
        setTimeout(() => unblockOrderId(oid), 30_000);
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
    positions: positions ?? [],
    openOrders: openOrders ?? [],
    markPrice,
    fundingRate,
    realtimePrices,
    isLoadingPositions,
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
