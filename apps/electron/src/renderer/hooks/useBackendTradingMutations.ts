import type { MarketType, ProtectionMode } from '@marketmind/types';
import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { getQueryKey } from '@trpc/react-query';
import { trpc } from '../utils/trpc';
import { patchExecutionFromAnswer, replaceOpenExecutionsInAllCaches } from '../services/executionCacheSync';
import { removeFromOpenOrderLists } from '../services/openOrderLists';
import { useOptimisticOrderOverrides } from '../context/OptimisticOrderOverridesContext';

const COLUMNS_OF_LEG = {
  stopLoss: ['stopLoss', 'stopLossOrderId', 'stopLossAlgoId', 'stopLossIsAlgo'],
  takeProfit: ['takeProfit', 'takeProfitOrderId', 'takeProfitAlgoId', 'takeProfitIsAlgo'],
} as const;

interface ProtectionAnswer {
  stopLoss?: string;
  takeProfit?: string;
  openExecutions: ({ id: string } & Record<string, unknown>)[];
}

const movedLegsOf = (
  request: { id: string; stopLoss?: number; takeProfit?: number },
  answer: ProtectionAnswer,
): Record<string, unknown> => {
  const row = answer.openExecutions.find(({ id }) => id === request.id);
  const columns = (['stopLoss', 'takeProfit'] as const).filter((leg) => request[leg] !== undefined).flatMap((leg) => {
    if (row) return COLUMNS_OF_LEG[leg].map((column) => [column, row[column]]);
    return answer[leg] === undefined ? [] : [[leg, answer[leg]]];
  });
  return Object.fromEntries(columns);
};

export const useBackendTradingMutations = () => {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { blockOrderId, unblockOrderId } = useOptimisticOrderOverrides();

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

  const invalidateTradingAnalytics = (opts: { daily?: boolean } = {}) => {
    void utils.analytics.getPerformance.invalidate();
    if (opts.daily) void utils.analytics.getDailyPerformance.invalidate();
  };

  const createOrderMutation = trpc.trading.createOrder.useMutation({
    onSuccess: (data) => {
      fanOutOpenExecutions(data);
      void utils.autoTrading.getActiveExecutions.invalidate();
      void utils.trading.getTradeExecutions.invalidate();
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
      void utils.futuresTrading.getOpenDbOrderIds.invalidate();
      invalidateTradingAnalytics({ daily: true });
      void utils.wallet.list.invalidate();
    },
  });

  const bringBackOrder = (orderId: string): void => {
    unblockOrderId(orderId);
    void utils.futuresTrading.getOpenOrders.invalidate();
    void utils.futuresTrading.getOpenAlgoOrders.invalidate();
    void utils.futuresTrading.getOpenDbOrderIds.invalidate();
    void utils.trading.getOrders.invalidate();
  };

  const cancelOrderMutation = trpc.trading.cancelOrder.useMutation({
    onMutate: ({ orderId }) => {
      if (orderId) {
        removeFromOpenOrderLists(queryClient, String(orderId));
        blockOrderId(String(orderId));
      }
    },
    onError: (_error, { orderId }) => bringBackOrder(orderId),
    onSuccess: (data, { orderId }) => {
      const wasCancelled = data.status === 'CANCELED';
      if (!wasCancelled) bringBackOrder(orderId);
      fanOutOpenExecutions(data, { isCancelledEntry: ({ entryOrderId }) => wasCancelled && entryOrderId === orderId });
      invalidateTradingAnalytics();
    },
  });

  const closeExecutionMutation = trpc.trading.closeTradeExecution.useMutation({
    onSuccess: (data) => {
      fanOutOpenExecutions(data);
      invalidateTradingAnalytics({ daily: true });
    },
  });

  const cancelExecutionMutation = trpc.trading.cancelTradeExecution.useMutation({
    onMutate: ({ id }) => {
      const activeExecCaches = queryClient.getQueriesData<{
        id: string;
        entryOrderId?: string | null;
        stopLossOrderId?: string | null;
        stopLossAlgoId?: string | null;
        takeProfitOrderId?: string | null;
        takeProfitAlgoId?: string | null;
      }[]>({
        queryKey: getQueryKey(trpc.autoTrading.getActiveExecutions),
      });
      for (const [, rows] of activeExecCaches) {
        if (!Array.isArray(rows)) continue;
        const target = rows.find((r) => r.id === id);
        if (!target) continue;
        const idsToBlock = [
          target.entryOrderId,
          target.stopLossOrderId,
          target.stopLossAlgoId,
          target.takeProfitOrderId,
          target.takeProfitAlgoId,
        ].filter((x): x is string => !!x).map(String);
        for (const oid of idsToBlock) {
          blockOrderId(oid);
        }
        return { blockedOrderIds: idsToBlock };
      }
      return { blockedOrderIds: [] };
    },
    onError: (_error, _input, hidden) => {
      for (const orderId of hidden?.blockedOrderIds ?? []) unblockOrderId(orderId);
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
    },
    onSuccess: (data, { id: cancelledId }) => {
      fanOutOpenExecutions(data, { isCancelledEntry: ({ id }) => id === cancelledId });
      invalidateTradingAnalytics();
    },
  });

  const updateExecutionSLTPMutation = trpc.trading.updateTradeExecutionSLTP.useMutation({
    onMutate: ({ id }) => {
      const activeExecCaches = queryClient.getQueriesData<{
        id: string;
        stopLossOrderId?: string | null;
        stopLossAlgoId?: string | null;
        takeProfitOrderId?: string | null;
        takeProfitAlgoId?: string | null;
      }[]>({
        queryKey: getQueryKey(trpc.autoTrading.getActiveExecutions),
      });
      for (const [, rows] of activeExecCaches) {
        if (!Array.isArray(rows)) continue;
        const target = rows.find((r) => r.id === id);
        if (!target) continue;
        const ids = [target.stopLossOrderId, target.stopLossAlgoId, target.takeProfitOrderId, target.takeProfitAlgoId]
          .filter((x): x is string => !!x).map(String);
        for (const oid of ids) {
          blockOrderId(oid);
        }
        break;
      }
    },
    onSuccess: (data, request) => {
      patchExecutionFromAnswer(queryClient, { id: request.id, ...movedLegsOf(request, data) });
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
      void utils.futuresTrading.getOpenOrders.invalidate();
    },
    onError: () => {
      void utils.autoTrading.getActiveExecutions.invalidate();
      void utils.trading.getTradeExecutions.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
      void utils.futuresTrading.getOpenOrders.invalidate();
    },
  });

  const cancelProtectionOrderMutation = trpc.trading.cancelIndividualProtectionOrder.useMutation({
    onMutate: ({ executionIds, type }) => {
      const activeExecCaches = queryClient.getQueriesData<{
        id: string;
        stopLossOrderId?: string | null;
        stopLossAlgoId?: string | null;
        takeProfitOrderId?: string | null;
        takeProfitAlgoId?: string | null;
      }[]>({
        queryKey: getQueryKey(trpc.autoTrading.getActiveExecutions),
      });
      const hiddenOrders = new Map<string, string[]>();
      for (const [, rows] of activeExecCaches) {
        if (!Array.isArray(rows)) continue;
        for (const execId of executionIds) {
          const target = rows.find((r) => r.id === execId);
          if (!target) continue;
          const ids = type === 'stopLoss'
            ? [target.stopLossOrderId, target.stopLossAlgoId]
            : [target.takeProfitOrderId, target.takeProfitAlgoId];
          const orderIds = ids.filter((x): x is string => !!x).map(String);
          hiddenOrders.set(execId, orderIds);
          for (const oid of orderIds) {
            blockOrderId(oid);
          }
        }
      }
      return { hiddenOrders };
    },
    onError: (_error, _input, hidden) => {
      for (const orderId of [...(hidden?.hiddenOrders.values() ?? [])].flat()) unblockOrderId(orderId);
    },
    onSuccess: (data, _input, hidden) => {
      const refused = data.results.filter(({ success }) => !success);
      for (const orderId of refused.flatMap(({ executionId }) => hidden?.hiddenOrders.get(executionId) ?? [])) unblockOrderId(orderId);
      fanOutOpenExecutions(data);
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
      void utils.futuresTrading.getOpenOrders.invalidate();
    },
  });

  const updatePendingEntryMutation = trpc.trading.updatePendingEntry.useMutation({
    onMutate: ({ id }) => {
      const activeExecCaches = queryClient.getQueriesData<{ id: string; entryOrderId?: string | null }[]>({
        queryKey: getQueryKey(trpc.autoTrading.getActiveExecutions),
      });
      for (const [, rows] of activeExecCaches) {
        if (!Array.isArray(rows)) continue;
        const target = rows.find((r) => r.id === id);
        if (target?.entryOrderId) {
          const oid = String(target.entryOrderId);
          removeFromOpenOrderLists(queryClient, oid);
          blockOrderId(oid);
          return { blockedOrderId: oid };
        }
      }
      return { blockedOrderId: null };
    },
    onError: (_error, _input, hidden) => {
      if (hidden?.blockedOrderId) unblockOrderId(hidden.blockedOrderId);
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
    },
    onSuccess: (data, { id }) => {
      patchExecutionFromAnswer(
        queryClient,
        {
          id,
          entryPrice: data.newPrice,
          limitEntryPrice: data.newPrice,
          quantity: data.newQty,
          ...(data.newOrderId ? { entryOrderId: data.newOrderId } : {}),
        },
        { isStillTrueOf: ({ status }) => status === 'pending' },
      );
      if (data?.oldOrderId) {
        removeFromOpenOrderLists(queryClient, String(data.oldOrderId));
      }
      void utils.futuresTrading.getOpenOrders.invalidate();
      void utils.futuresTrading.getOpenAlgoOrders.invalidate();
    },
  });

  const createOrder = useCallback(
    async (data: {
      walletId: string;
      symbol: string;
      side: 'BUY' | 'SELL';
      type: 'MARKET' | 'LIMIT' | 'STOP_LOSS' | 'STOP_LOSS_LIMIT' | 'TAKE_PROFIT' | 'TAKE_PROFIT_LIMIT' | 'STOP_MARKET' | 'TAKE_PROFIT_MARKET';
      quantity?: string;
      percent?: number;
      referencePrice?: number;
      price?: string;
      stopPrice?: string;
      reduceOnly?: boolean;
      setupId?: string;
      setupType?: string;
      marketType?: MarketType;
      stopLoss?: string;
      takeProfit?: string;
      protectionMode?: ProtectionMode;
    }) => {
      return createOrderMutation.mutateAsync(data);
    },
    [createOrderMutation]
  );

  const cancelOrder = useCallback(
    async (data: { walletId: string; symbol: string; orderId: string; marketType?: MarketType }) => {
      return cancelOrderMutation.mutateAsync(data);
    },
    [cancelOrderMutation]
  );

  const closeExecution = useCallback(
    async (id: string, exitPrice: string) => {
      return closeExecutionMutation.mutateAsync({ id, exitPrice });
    },
    [closeExecutionMutation]
  );

  const cancelExecution = useCallback(
    async (id: string) => {
      return cancelExecutionMutation.mutateAsync({ id });
    },
    [cancelExecutionMutation]
  );

  const updateExecutionSLTP = useCallback(
    async (id: string, updates: { stopLoss?: number; takeProfit?: number }) => {
      return updateExecutionSLTPMutation.mutateAsync({ id, ...updates });
    },
    [updateExecutionSLTPMutation]
  );

  const cancelProtectionOrder = useCallback(
    async (executionIds: string[], type: 'stopLoss' | 'takeProfit') => {
      return cancelProtectionOrderMutation.mutateAsync({ executionIds, type });
    },
    [cancelProtectionOrderMutation]
  );

  const updatePendingEntry = useCallback(
    async (data: { id: string; newPrice: number }) => updatePendingEntryMutation.mutateAsync(data),
    [updatePendingEntryMutation]
  );

  return {
    createOrder,
    cancelOrder,
    closeExecution,
    cancelExecution,
    updateExecutionSLTP,
    cancelProtectionOrder,
    updatePendingEntry,
    isCreatingOrder: createOrderMutation.isPending,
    isCancelingOrder: cancelOrderMutation.isPending,
    isClosingExecution: closeExecutionMutation.isPending,
    isCancelingExecution: cancelExecutionMutation.isPending,
    isUpdatingExecutionSLTP: updateExecutionSLTPMutation.isPending,
    isCancelingProtectionOrder: cancelProtectionOrderMutation.isPending,
    createOrderError: createOrderMutation.error,
    cancelOrderError: cancelOrderMutation.error,
    closeExecutionError: closeExecutionMutation.error,
    cancelExecutionError: cancelExecutionMutation.error,
    updateExecutionSLTPError: updateExecutionSLTPMutation.error,
    cancelProtectionOrderError: cancelProtectionOrderMutation.error,
  };
};
