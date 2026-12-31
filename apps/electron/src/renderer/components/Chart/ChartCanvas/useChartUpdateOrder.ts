import type { Order } from '@marketmind/types';
import { roundTradingPrice } from '@marketmind/utils';
import type { useBackendTradingMutations } from '@renderer/hooks/useBackendTradingMutations';
import { useToast } from '@renderer/hooks/useToast';
import { cancelFailureReason } from '@renderer/utils/cancelFailureReason';
import { protectionUpdateNotice } from '@renderer/utils/protectionUpdateNotice';
import { trpc } from '@renderer/utils/trpc';
import { protectionUpdateOf } from '@renderer/utils/trpcErrorCode';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { getQueryKey } from '@trpc/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { BackendExecution, ExitType } from '../orderLineTypes';
import { parseCloseTarget } from './closeOrderTargetParser';
import type { UseChartTradingActionsProps } from './useChartTradingActions';
import type { OptimisticOverride } from '@renderer/context/OptimisticOrderOverridesContext';
import type { ActiveExecutionRow } from './tradeRows';
import type { OrderActivity } from './useOrderActivity';

interface UseChartUpdateOrderProps extends Pick<
  UseChartTradingActionsProps,
  'manager' | 'allExecutions' | 'applyOptimistic' | 'clearOptimistic' | 'blockOrderId'
> {
  activity: OrderActivity;
  mutations: Pick<ReturnType<typeof useBackendTradingMutations>, 'updateExecutionSLTP' | 'updatePendingEntry'>;
}

type ExitPrices = Partial<Record<ExitType, number>>;

const exitPricesOf = ({ stopLoss, takeProfit }: Partial<Order>): ExitPrices => ({
  ...(stopLoss !== undefined && { stopLoss }),
  ...(takeProfit !== undefined && { takeProfit }),
});

const exitPatchesOf = ({ stopLoss, takeProfit }: ExitPrices): OptimisticOverride['patches'] => ({
  ...(stopLoss !== undefined && { stopLoss: stopLoss.toString() }),
  ...(takeProfit !== undefined && { takeProfit: takeProfit.toString() }),
});

const previousExitsOf = (execution: BackendExecution | undefined, prices: ExitPrices): OptimisticOverride['previousValues'] => ({
  ...(prices.stopLoss !== undefined && { stopLoss: execution?.stopLoss }),
  ...(prices.takeProfit !== undefined && { takeProfit: execution?.takeProfit }),
});

const entryOrderIdOf = (queryClient: QueryClient, executionId: string): string | null => {
  const caches = queryClient.getQueriesData<ActiveExecutionRow[]>({
    queryKey: getQueryKey(trpc.autoTrading.getActiveExecutions),
  });
  for (const [, rows] of caches) {
    if (!Array.isArray(rows)) continue;
    const entryOrderId = rows.find(({ id }) => id === executionId)?.entryOrderId;
    if (entryOrderId) return entryOrderId;
  }
  return null;
};

export const useChartUpdateOrder = ({
  manager,
  allExecutions,
  applyOptimistic,
  clearOptimistic,
  blockOrderId,
  activity: { markBusy, markSettled, flash },
  mutations: { updateExecutionSLTP, updatePendingEntry },
}: UseChartUpdateOrderProps): ((id: string, updates: Partial<Order>) => void) => {
  const { t } = useTranslation();
  const { error: toastError } = useToast();
  const queryClient = useQueryClient();

  const moveEntry = useCallback(async (id: string, entryPrice: number): Promise<void> => {
    const execution = allExecutions.find((candidate) => candidate.id === id);
    const patches = { entryPrice: roundTradingPrice(entryPrice) };
    applyOptimistic(id, patches, { entryPrice: execution?.entryPrice });
    markBusy(id);
    const entryOrderId = entryOrderIdOf(queryClient, id);
    if (entryOrderId) blockOrderId(entryOrderId);
    manager?.markDirty('overlays');

    try {
      await updatePendingEntry({ id, newPrice: entryPrice });
      clearOptimistic(id, patches);
      flash(id);
    } catch (error) {
      clearOptimistic(id, patches);
      toastError(t('trading.order.entryUpdateFailed'), cancelFailureReason(error, t));
    } finally {
      markSettled(id);
      manager?.markDirty('overlays');
    }
  }, [allExecutions, applyOptimistic, clearOptimistic, blockOrderId, queryClient, updatePendingEntry, markBusy, markSettled, flash, manager, toastError, t]);

  const moveExits = useCallback(async (id: string, prices: ExitPrices): Promise<void> => {
    const execution = allExecutions.find((candidate) => candidate.id === id);
    const patches = exitPatchesOf(prices);
    applyOptimistic(id, patches, previousExitsOf(execution, prices));
    markBusy(id);
    manager?.markDirty('overlays');

    try {
      await updateExecutionSLTP(id, prices);
      clearOptimistic(id, patches);
      flash(`${id}-${prices.takeProfit === undefined ? 'sl' : 'tp'}`);
    } catch (error) {
      const update = protectionUpdateOf(error);
      clearOptimistic(id, patches, Object.fromEntries((update?.changed ?? []).map(({ leg, price }) => [leg, price])));
      const notice = update ? protectionUpdateNotice(t, update) : null;
      if (notice) toastError(notice.title, notice.description);
      else toastError(t('trading.order.slTpUpdateFailed'), error instanceof Error ? error.message : undefined);
    } finally {
      markSettled(id);
      manager?.markDirty('overlays');
    }
  }, [allExecutions, applyOptimistic, clearOptimistic, updateExecutionSLTP, markBusy, markSettled, flash, manager, toastError, t]);

  return useCallback((id: string, updates: Partial<Order>): void => {
    if (!id) return;
    if (parseCloseTarget(id).kind === 'exchange') {
      toastError(t('trading.order.entryUpdateFailed'), t('trading.order.orderWithoutTradeNotMoved'));
      return;
    }
    if (updates.entryPrice !== undefined) {
      void moveEntry(id, updates.entryPrice);
      return;
    }
    const prices = exitPricesOf(updates);
    if (Object.keys(prices).length > 0) void moveExits(id, prices);
  }, [moveEntry, moveExits, toastError, t]);
};
