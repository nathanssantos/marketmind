import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useOptimisticOrderOverrides } from '../context/OptimisticOrderOverridesContext';
import {
  applyOpenExecutionsAnswer,
  listCachedActiveExecutions,
  patchExecutionFromAnswer,
  protectionOrderIdsOf,
  type ProtectionLeg,
} from '../services/executionCacheSync';
import { removeFromOpenOrderLists } from '../services/openOrderLists';
import type { RouterInputs, RouterOutputs, SendMutation } from '../services/trpc';
import { trpc } from '../utils/trpc';

type TradingInputs = RouterInputs['trading'];
type TradingOutputs = RouterOutputs['trading'];

const PROTECTION_LEGS: readonly ProtectionLeg[] = ['stopLoss', 'takeProfit'];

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
  const columns = PROTECTION_LEGS.filter((leg) => request[leg] !== undefined).flatMap((leg): [string, unknown][] => {
    if (row) return COLUMNS_OF_LEG[leg].map((column) => [column, row[column]]);
    return answer[leg] === undefined ? [] : [[leg, answer[leg]]];
  });
  return Object.fromEntries<unknown>(columns);
};

export interface BackendTradingMutations {
  createOrder: SendMutation<'trading', 'createOrder'>;
  cancelOrder: SendMutation<'trading', 'cancelOrder'>;
  closeExecution: (id: string, exitPrice: string) => Promise<TradingOutputs['closeTradeExecution']>;
  cancelExecution: (id: string) => Promise<TradingOutputs['cancelTradeExecution']>;
  updateExecutionSLTP: (
    id: string,
    updates: Pick<TradingInputs['updateTradeExecutionSLTP'], ProtectionLeg>,
  ) => Promise<TradingOutputs['updateTradeExecutionSLTP']>;
  cancelProtectionOrder: (
    executionIds: string[],
    type: ProtectionLeg,
  ) => Promise<TradingOutputs['cancelIndividualProtectionOrder']>;
  updatePendingEntry: SendMutation<'trading', 'updatePendingEntry'>;
  isCreatingOrder: boolean;
  isClosingExecution: boolean;
}

export const useBackendTradingMutations = (): BackendTradingMutations => {
  const utils = trpc.useUtils();
  const queryClient = useQueryClient();
  const { blockOrderId, unblockOrderId } = useOptimisticOrderOverrides();

  const refreshOpenOrders = (): void => {
    void utils.futuresTrading.getOpenOrders.invalidate();
    void utils.futuresTrading.getOpenAlgoOrders.invalidate();
  };

  const refreshExecutions = (): void => {
    void utils.autoTrading.getActiveExecutions.invalidate();
    void utils.trading.getTradeExecutions.invalidate();
  };

  const refreshAnalytics = (): void => {
    void utils.analytics.getPerformance.invalidate();
  };

  const refreshAnalyticsOfTheDay = (): void => {
    refreshAnalytics();
    void utils.analytics.getDailyPerformance.invalidate();
  };

  const hideOrders = (orderIds: string[]): string[] => {
    orderIds.forEach(blockOrderId);
    return orderIds;
  };

  const createOrderMutation = trpc.trading.createOrder.useMutation({
    onSuccess: (data) => {
      applyOpenExecutionsAnswer(queryClient, data);
      refreshExecutions();
      refreshOpenOrders();
      void utils.futuresTrading.getOpenDbOrderIds.invalidate();
      refreshAnalyticsOfTheDay();
      void utils.wallet.list.invalidate();
    },
  });

  const bringBackOrder = (orderId: string): void => {
    unblockOrderId(orderId);
    refreshOpenOrders();
    void utils.futuresTrading.getOpenDbOrderIds.invalidate();
    void utils.trading.getOrders.invalidate();
  };

  const cancelOrderMutation = trpc.trading.cancelOrder.useMutation({
    onMutate: ({ orderId }) => {
      if (!orderId) return;
      removeFromOpenOrderLists(queryClient, orderId);
      blockOrderId(orderId);
    },
    onError: (_error, { orderId }) => bringBackOrder(orderId),
    onSuccess: (data, { orderId }) => {
      const wasCancelled = data.status === 'CANCELED';
      if (!wasCancelled) bringBackOrder(orderId);
      applyOpenExecutionsAnswer(queryClient, data, {
        isCancelledEntry: ({ entryOrderId }) => wasCancelled && entryOrderId === orderId,
      });
      refreshAnalytics();
    },
  });

  const closeExecutionMutation = trpc.trading.closeTradeExecution.useMutation({
    onSuccess: (data) => {
      applyOpenExecutionsAnswer(queryClient, data);
      refreshAnalyticsOfTheDay();
    },
  });

  const cancelExecutionMutation = trpc.trading.cancelTradeExecution.useMutation({
    onMutate: ({ id: cancelledId }) => {
      const row = listCachedActiveExecutions(queryClient).find(({ id }) => id === cancelledId);
      if (!row) return { hiddenOrderIds: [] };
      const protectionIds = PROTECTION_LEGS.flatMap((leg) => protectionOrderIdsOf(row, leg));
      return { hiddenOrderIds: hideOrders(row.entryOrderId ? [row.entryOrderId, ...protectionIds] : protectionIds) };
    },
    onError: (_error, _input, hidden) => {
      hidden?.hiddenOrderIds.forEach(unblockOrderId);
      refreshOpenOrders();
    },
    onSuccess: (data, { id: cancelledId }) => {
      applyOpenExecutionsAnswer(queryClient, data, { isCancelledEntry: ({ id }) => id === cancelledId });
      refreshAnalytics();
    },
  });

  const updateExecutionSLTPMutation = trpc.trading.updateTradeExecutionSLTP.useMutation({
    onMutate: ({ id: movedId }) => {
      const row = listCachedActiveExecutions(queryClient).find(({ id }) => id === movedId);
      if (row) hideOrders(PROTECTION_LEGS.flatMap((leg) => protectionOrderIdsOf(row, leg)));
    },
    onSuccess: (data, request) => {
      patchExecutionFromAnswer(queryClient, { id: request.id, ...movedLegsOf(request, data) });
      refreshOpenOrders();
    },
    onError: () => {
      refreshExecutions();
      refreshOpenOrders();
    },
  });

  const cancelProtectionOrderMutation = trpc.trading.cancelIndividualProtectionOrder.useMutation({
    onMutate: ({ executionIds, type }) => {
      const rows = listCachedActiveExecutions(queryClient).filter(({ id }) => executionIds.includes(id));
      return { hiddenOrders: new Map(rows.map((row) => [row.id, hideOrders(protectionOrderIdsOf(row, type))])) };
    },
    onError: (_error, _input, hidden) => {
      [...(hidden?.hiddenOrders.values() ?? [])].flat().forEach(unblockOrderId);
    },
    onSuccess: (data, _input, { hiddenOrders }) => {
      const refused = data.results.filter(({ success }) => !success);
      refused.flatMap(({ executionId }) => hiddenOrders.get(executionId) ?? []).forEach(unblockOrderId);
      applyOpenExecutionsAnswer(queryClient, data);
      refreshOpenOrders();
    },
  });

  const updatePendingEntryMutation = trpc.trading.updatePendingEntry.useMutation({
    onMutate: ({ id: movedId }) => {
      const movedRow = listCachedActiveExecutions(queryClient).find(({ id, entryOrderId }) => id === movedId && entryOrderId);
      if (!movedRow?.entryOrderId) return { hiddenOrderId: null };
      removeFromOpenOrderLists(queryClient, movedRow.entryOrderId);
      blockOrderId(movedRow.entryOrderId);
      return { hiddenOrderId: movedRow.entryOrderId };
    },
    onError: (_error, _input, hidden) => {
      if (hidden?.hiddenOrderId) unblockOrderId(hidden.hiddenOrderId);
      refreshOpenOrders();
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
      if (data.oldOrderId) removeFromOpenOrderLists(queryClient, data.oldOrderId);
      refreshOpenOrders();
    },
  });

  const { mutateAsync: closeExecution } = closeExecutionMutation;
  const { mutateAsync: cancelExecution } = cancelExecutionMutation;
  const { mutateAsync: updateExecutionSLTP } = updateExecutionSLTPMutation;
  const { mutateAsync: cancelProtectionOrder } = cancelProtectionOrderMutation;

  return {
    createOrder: createOrderMutation.mutateAsync,
    cancelOrder: cancelOrderMutation.mutateAsync,
    closeExecution: useCallback((id, exitPrice) => closeExecution({ id, exitPrice }), [closeExecution]),
    cancelExecution: useCallback((id) => cancelExecution({ id }), [cancelExecution]),
    updateExecutionSLTP: useCallback((id, updates) => updateExecutionSLTP({ id, ...updates }), [updateExecutionSLTP]),
    cancelProtectionOrder: useCallback(
      (executionIds, type) => cancelProtectionOrder({ executionIds, type }),
      [cancelProtectionOrder],
    ),
    updatePendingEntry: updatePendingEntryMutation.mutateAsync,
    isCreatingOrder: createOrderMutation.isPending,
    isClosingExecution: closeExecutionMutation.isPending,
  };
};
