import { getKlineClose } from '@marketmind/types';
import type { useBackendTradingMutations } from '@renderer/hooks/useBackendTradingMutations';
import { useToast } from '@renderer/hooks/useToast';
import { cancelFailureReason } from '@renderer/utils/cancelFailureReason';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { BackendExecution, ExitType } from '../orderLineTypes';
import { parseCloseTarget } from './closeOrderTargetParser';
import { useCancelFuturesOrder } from './useCancelFuturesOrder';
import type { UseChartTradingActionsProps } from './useChartTradingActions';
import { afterFlash, type OrderActivity } from './useOrderActivity';

const CANCELLED = { status: 'cancelled' } as const;

interface UseChartCloseActionsProps extends Pick<
  UseChartTradingActionsProps,
  | 'symbol'
  | 'manager'
  | 'backendWalletId'
  | 'allExecutions'
  | 'closingSnapshotsRef'
  | 'setClosingVersion'
  | 'applyOptimistic'
  | 'clearOptimistic'
  | 'blockOrderId'
  | 'unblockOrderId'
  | 'setOrderToClose'
> {
  activity: OrderActivity;
  mutations: Pick<ReturnType<typeof useBackendTradingMutations>, 'closeExecution' | 'cancelExecution' | 'cancelProtectionOrder'>;
  disableSymbolTrailingStop: () => void;
}

export interface ChartCloseActions {
  handleOrderCloseRequest: (orderId: string | null) => void;
  handleConfirmCloseOrder: (orderToClose: string | null) => Promise<void>;
}

export const useChartCloseActions = ({
  symbol,
  manager,
  backendWalletId,
  allExecutions,
  closingSnapshotsRef,
  setClosingVersion,
  applyOptimistic,
  clearOptimistic,
  blockOrderId,
  unblockOrderId,
  setOrderToClose,
  activity: { markBusy, markSettled, flash },
  mutations: { closeExecution, cancelExecution, cancelProtectionOrder },
  disableSymbolTrailingStop,
}: UseChartCloseActionsProps): ChartCloseActions => {
  const { t } = useTranslation();
  const { error: toastError } = useToast();
  const cancelFuturesOrder = useCancelFuturesOrder({ blockOrderId, unblockOrderId });

  const cancelPendingOrder = useCallback(async (id: string, requestCancel: () => Promise<unknown>): Promise<void> => {
    flash(id);
    applyOptimistic(id, CANCELLED, { status: 'pending' });
    markBusy(id);
    manager?.markDirty('overlays');
    try {
      await requestCancel();
      manager?.markDirty('overlays');
    } catch (error) {
      clearOptimistic(id, CANCELLED);
      toastError(t('trading.order.cancelFailed'), cancelFailureReason(error, t));
    } finally {
      afterFlash(() => {
        markSettled(id);
        manager?.markDirty('overlays');
      });
    }
  }, [flash, applyOptimistic, clearOptimistic, markBusy, markSettled, manager, toastError, t]);

  const handleOrderCloseRequest = useCallback((orderId: string | null): void => {
    const target = parseCloseTarget(orderId);

    switch (target.kind) {
      case 'modal-clear':
        setOrderToClose(null);
        return;

      case 'ts-disable':
        if (backendWalletId && symbol) setOrderToClose(orderId);
        return;

      case 'sltp':
        setOrderToClose(orderId);
        return;

      case 'exchange': {
        const { rawId, exchangeOrderId, isAlgo } = target;
        if (!backendWalletId || !symbol || !exchangeOrderId) return;
        void cancelPendingOrder(rawId, () =>
          cancelFuturesOrder({ walletId: backendWalletId, symbol, orderId: exchangeOrderId, ...(isAlgo && { isAlgo }) }));
        return;
      }

      case 'execution': {
        const execution = allExecutions.find(({ id }) => id === target.executionId);
        if (execution?.status === 'pending') void cancelPendingOrder(execution.id, () => cancelExecution(execution.id));
        else if (execution) setOrderToClose(target.executionId);
      }
    }
  }, [allExecutions, cancelExecution, cancelFuturesOrder, cancelPendingOrder, setOrderToClose, backendWalletId, symbol]);

  const removeProtection = useCallback(async (executionIds: string[], type: ExitType): Promise<void> => {
    if (executionIds.length === 0) return;
    const removed = { [type]: null };
    for (const id of executionIds) flash(`${id}-${type === 'stopLoss' ? 'sl' : 'tp'}`);
    for (const id of executionIds) {
      const execution = allExecutions.find((candidate) => candidate.id === id);
      applyOptimistic(id, removed, { [type]: execution?.[type] });
      markBusy(id);
    }
    manager?.markDirty('overlays');

    try {
      const { results } = await cancelProtectionOrder(executionIds, type);
      const refused = results.filter(({ success }) => !success);
      if (refused.length === 0) return;
      for (const { executionId } of refused) clearOptimistic(executionId, removed);
      const reasons = new Set(refused.flatMap(({ error }) => error ?? []));
      toastError(t('trading.order.cancelFailed'), [...reasons].join('\n') || undefined);
    } catch (error) {
      for (const id of executionIds) clearOptimistic(id, removed);
      toastError(t('trading.order.cancelFailed'), cancelFailureReason(error, t));
    } finally {
      afterFlash(() => {
        executionIds.forEach(markSettled);
        manager?.markDirty('overlays');
      });
    }
  }, [allExecutions, applyOptimistic, clearOptimistic, cancelProtectionOrder, flash, markBusy, markSettled, manager, toastError, t]);

  const closePosition = useCallback(async (execution: BackendExecution): Promise<void> => {
    flash(execution.id);
    closingSnapshotsRef.current.set(execution.id, execution);
    setClosingVersion((version) => version + 1);
    markBusy(execution.id);
    manager?.markDirty('overlays');

    try {
      const lastKline = manager?.getKlines().at(-1);
      await closeExecution(execution.id, lastKline ? getKlineClose(lastKline).toString() : '0');
      manager?.markDirty('overlays');
    } catch (error) {
      toastError(t('trading.order.closeFailed'), error instanceof Error ? error.message : undefined);
    } finally {
      afterFlash(() => {
        closingSnapshotsRef.current.delete(execution.id);
        setClosingVersion((version) => version + 1);
        markSettled(execution.id);
        manager?.markDirty('overlays');
      });
    }
  }, [closeExecution, closingSnapshotsRef, setClosingVersion, flash, markBusy, markSettled, manager, toastError, t]);

  const handleConfirmCloseOrder = useCallback(async (orderToClose: string | null): Promise<void> => {
    const target = parseCloseTarget(orderToClose);
    if (target.kind === 'ts-disable') {
      setOrderToClose(null);
      disableSymbolTrailingStop();
      return;
    }
    if (!orderToClose || !manager) return;

    setOrderToClose(null);
    if (target.kind === 'sltp') {
      await removeProtection(target.executionIds, target.sltpType);
      return;
    }
    const execution = allExecutions.find(({ id }) => id === orderToClose);
    if (execution) await closePosition(execution);
  }, [manager, allExecutions, setOrderToClose, disableSymbolTrailingStop, removeProtection, closePosition]);

  return { handleOrderCloseRequest, handleConfirmCloseOrder };
};
