import type { MarketType, Order } from '@marketmind/types';
import type { ClosableEntry } from '@renderer/components/Trading/entriesClosedTogether';
import { useBackendTradingMutations } from '@renderer/hooks/useBackendTradingMutations';
import { useToast } from '@renderer/hooks/useToast';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { formatChartPrice } from '@renderer/utils/formatters';
import { trpc } from '@renderer/utils/trpc';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { mapExecutionToOrder } from '../executionToOrder';
import type { BackendExecution } from '../orderLineTypes';
import type { RefusedTarget } from '../useOrderDragHandler';
import type { UnconfirmedEntry } from './unconfirmedEntries';
import { useChartCloseActions } from './useChartCloseActions';
import { useChartEntryActions, type ChartEntryActions } from './useChartEntryActions';
import type { OptimisticOverride } from '@renderer/context/OptimisticOrderOverridesContext';
import { useChartUpdateOrder } from './useChartUpdateOrder';
import { useOrderActivity } from './useOrderActivity';

export interface UseChartTradingActionsProps {
  symbol?: string;
  marketType?: MarketType;
  manager: CanvasManager | null;
  backendWalletId: string | undefined;
  backendExecutions: ClosableEntry[] | undefined;
  allExecutions: BackendExecution[];
  setOptimisticExecutions: Dispatch<SetStateAction<UnconfirmedEntry[]>>;
  orderLoadingMapRef: RefObject<Map<string, number>>;
  orderFlashMapRef: RefObject<Map<string, number>>;
  closingSnapshotsRef: RefObject<Map<string, BackendExecution>>;
  setClosingVersion: Dispatch<SetStateAction<number>>;
  applyOptimistic: (id: string, patches: OptimisticOverride['patches'], previousValues: OptimisticOverride['previousValues']) => void;
  clearOptimistic: (
    id: string,
    expectedPatches?: OptimisticOverride['patches'],
    confirmedPatches?: OptimisticOverride['patches'],
  ) => void;
  blockOrderId: (orderId: string) => void;
  unblockOrderId: (orderId: string) => void;
  latestKlinesPriceRef: RefObject<number>;
  setOrderToClose: (id: string | null) => void;
}

export interface ChartTradingActions
  extends Omit<ChartEntryActions, 'getOrderQuantity'>, Pick<ReturnType<typeof useChartCloseActions>, 'handleOrderCloseRequest' | 'handleConfirmCloseOrder'> {
  handleUpdateOrder: ReturnType<typeof useChartUpdateOrder>;
  handleTargetRefused: (refused: RefusedTarget) => void;
  draggableOrders: Order[];
  warning: ReturnType<typeof useToast>['warning'];
  updateTsConfig: ReturnType<typeof trpc.trading.updateSymbolTrailingConfig.useMutation>;
}

export const useChartTradingActions = (props: UseChartTradingActionsProps): ChartTradingActions => {
  const { symbol, backendWalletId, allExecutions, orderLoadingMapRef, orderFlashMapRef } = props;
  const { t } = useTranslation();
  const { warning, error: toastError } = useToast();
  const utils = trpc.useUtils();
  const mutations = useBackendTradingMutations();
  const activity = useOrderActivity(orderLoadingMapRef, orderFlashMapRef);

  const updateTsConfig = trpc.trading.updateSymbolTrailingConfig.useMutation({
    onSuccess: () => {
      void utils.trading.getSymbolTrailingConfig.invalidate();
    },
    onError: (error) => {
      toastError(t('positionTrailingStop.activationFailed'), error.message);
    },
  });

  const disableSymbolTrailingStop = useCallback((): void => {
    if (!backendWalletId || !symbol) return;
    updateTsConfig.mutate({ walletId: backendWalletId, symbol, useIndividualConfig: true, trailingStopEnabled: false });
  }, [backendWalletId, symbol, updateTsConfig]);

  const { handleLongEntry, handleShortEntry, handleGridConfirm } = useChartEntryActions({
    ...props,
    flash: activity.flash,
    addBackendOrder: mutations.createOrder,
  });
  const { handleOrderCloseRequest, handleConfirmCloseOrder } = useChartCloseActions({ ...props, activity, mutations, disableSymbolTrailingStop });
  const handleUpdateOrder = useChartUpdateOrder({ ...props, activity, mutations });

  const handleTargetRefused = useCallback(({ entryPrice, side }: RefusedTarget): void => {
    const entry = formatChartPrice(entryPrice);
    warning(
      t('trading.order.targetNotMoved.title'),
      side === 'LONG' ? t('trading.order.targetNotMoved.long', { entry }) : t('trading.order.targetNotMoved.short', { entry }),
    );
  }, [warning, t]);

  const draggableOrders = useMemo((): Order[] =>
    allExecutions
      .filter(({ status }) => status === 'open' || status === 'pending')
      .map((execution) => mapExecutionToOrder(execution, backendWalletId ?? '')),
  [allExecutions, backendWalletId]);

  return {
    handleLongEntry,
    handleShortEntry,
    handleOrderCloseRequest,
    handleConfirmCloseOrder,
    handleUpdateOrder,
    handleTargetRefused,
    handleGridConfirm,
    draggableOrders,
    warning,
    updateTsConfig,
  };
};
