import type { MarketType, PositionSide } from '@marketmind/types';
import { roundTradingPrice } from '@marketmind/utils';
import { totalQuantityOf } from '@renderer/components/Trading/entriesClosedTogether';
import type { useBackendTradingMutations } from '@renderer/hooks/useBackendTradingMutations';
import { useOrderQuantity } from '@renderer/hooks/useOrderQuantity';
import { useToast } from '@renderer/hooks/useToast';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { BackendExecution } from '../orderLineTypes';
import { createOptimisticEntry, submitEntryOrder } from './chartOrderHelpers';
import { afterAnswer } from './unconfirmedEntries';
import type { OrderActivity } from './useOrderActivity';
import type { UseChartTradingActionsProps } from './useChartTradingActions';

const DEFAULT_MARKET_TYPE: MarketType = 'FUTURES';

interface UseChartEntryActionsProps extends Pick<
  UseChartTradingActionsProps,
  | 'symbol'
  | 'marketType'
  | 'manager'
  | 'backendWalletId'
  | 'backendExecutions'
  | 'allExecutions'
  | 'setOptimisticExecutions'
  | 'orderLoadingMapRef'
  | 'latestKlinesPriceRef'
> {
  flash: OrderActivity['flash'];
  addBackendOrder: ReturnType<typeof useBackendTradingMutations>['createOrder'];
}

interface EntryRequest {
  side: PositionSide;
  price: number;
  quantity: string;
  reduceOnly: boolean;
}

interface GridEntry {
  id: string;
  price: number;
  quantity: string;
}

export interface ChartEntryActions {
  handleLongEntry: (price: number) => Promise<void>;
  handleShortEntry: (price: number) => Promise<void>;
  handleGridConfirm: (prices: number[], side: 'BUY' | 'SELL') => Promise<void>;
  getOrderQuantity: (price: number) => string;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const openPositionsOf = (executions: BackendExecution[] | undefined, symbol: string, side: PositionSide): BackendExecution[] =>
  (executions ?? []).filter((execution) => execution.symbol === symbol && execution.side === side && execution.status === 'open');

export const useChartEntryActions = ({
  symbol,
  marketType = DEFAULT_MARKET_TYPE,
  manager,
  backendWalletId,
  backendExecutions,
  allExecutions,
  setOptimisticExecutions,
  orderLoadingMapRef,
  latestKlinesPriceRef,
  flash,
  addBackendOrder,
}: UseChartEntryActionsProps): ChartEntryActions => {
  const { t } = useTranslation();
  const { warning, error: toastError } = useToast();
  const { getQuantity: getOrderQuantity, getShareOfHolding, isReady, notReadyReason } = useOrderQuantity(symbol, marketType);

  const submitEntry = useCallback(async ({ side, price, quantity, reduceOnly }: EntryRequest): Promise<void> => {
    if (!backendWalletId || !symbol) return;
    const marketPrice = latestKlinesPriceRef.current;
    const optimisticId = createOptimisticEntry({
      symbol,
      side,
      price,
      marketType,
      getOrderQuantity: () => quantity,
      rowIdsBefore: new Set(allExecutions.map(({ id }) => id)),
      setOptimisticExecutions,
      orderLoadingMapRef,
      manager,
    });

    try {
      const answer = await submitEntryOrder({
        backendWalletId,
        symbol,
        side: side === 'LONG' ? 'BUY' : 'SELL',
        price,
        marketPrice,
        quantity,
        reduceOnly,
        marketType,
        addBackendOrder,
      });
      setOptimisticExecutions((entries) => afterAnswer(entries, optimisticId, answer));
      flash(optimisticId);
    } catch (error) {
      toastError(t('trading.order.failed'), messageOf(error));
      setOptimisticExecutions((entries) => entries.filter(({ id }) => id !== optimisticId));
    } finally {
      orderLoadingMapRef.current.delete(optimisticId);
      manager?.markDirty('overlays');
    }
  }, [backendWalletId, symbol, marketType, allExecutions, setOptimisticExecutions, orderLoadingMapRef, latestKlinesPriceRef, manager, addBackendOrder, flash, toastError, t]);

  const handleLongEntry = useCallback(async (price: number): Promise<void> => {
    if (!backendWalletId) { warning(t('trading.ticket.noWallet')); return; }
    if (!symbol) return;
    if (!isReady) {
      toastError(notReadyReason ?? t('chart.quickTrade.invalidQuantityError'));
      return;
    }

    const reduceOnly = openPositionsOf(backendExecutions, symbol, 'SHORT').length > 0;
    await submitEntry({ side: 'LONG', price, quantity: getOrderQuantity(price), reduceOnly });
  }, [backendWalletId, symbol, isReady, notReadyReason, backendExecutions, getOrderQuantity, submitEntry, warning, toastError, t]);

  const handleShortEntry = useCallback(async (price: number): Promise<void> => {
    if (!backendWalletId) { warning(t('trading.ticket.noWallet')); return; }
    if (!symbol) return;

    const openLongs = openPositionsOf(backendExecutions, symbol, 'LONG');
    const isSpot = marketType === 'SPOT';
    if (isSpot && openLongs.length === 0) {
      toastError(t('trading.spot.shortNotAllowed'));
      return;
    }
    if (!isSpot && !isReady) {
      toastError(notReadyReason ?? t('chart.quickTrade.invalidQuantityError'));
      return;
    }

    const quantity = isSpot ? getShareOfHolding(parseFloat(totalQuantityOf(openLongs))) : getOrderQuantity(price);
    await submitEntry({ side: 'SHORT', price, quantity, reduceOnly: openLongs.length > 0 });
  }, [backendWalletId, symbol, marketType, isReady, notReadyReason, backendExecutions, getOrderQuantity, getShareOfHolding, submitEntry, warning, toastError, t]);

  const drawGridEntries = useCallback((entries: GridEntry[], gridSymbol: string, side: PositionSide): void => {
    const rowIdsBefore = new Set(allExecutions.map(({ id }) => id));
    for (const { id, price, quantity } of entries) {
      setOptimisticExecutions((previous) => [...previous, {
        id,
        symbol: gridSymbol,
        side,
        entryPrice: roundTradingPrice(price),
        quantity,
        stopLoss: null,
        takeProfit: null,
        status: 'pending',
        setupType: null,
        marketType,
        openedAt: new Date(),
        triggerKlineOpenTime: null,
        fibonacciProjection: null,
        rowIdsBefore,
      }]);
      orderLoadingMapRef.current.set(id, Date.now());
    }
    manager?.markDirty('overlays');
  }, [allExecutions, marketType, setOptimisticExecutions, orderLoadingMapRef, manager]);

  const forgetGridEntries = useCallback((entries: GridEntry[]): void => {
    const forgottenIds = new Set(entries.map(({ id }) => id));
    setOptimisticExecutions((previous) => previous.filter(({ id }) => !forgottenIds.has(id)));
    for (const id of forgottenIds) orderLoadingMapRef.current.delete(id);
  }, [setOptimisticExecutions, orderLoadingMapRef]);

  const handleGridConfirm = useCallback(async (prices: number[], side: 'BUY' | 'SELL'): Promise<void> => {
    if (!backendWalletId || !symbol) return;
    if (marketType === 'SPOT' && side === 'SELL') {
      toastError(t('trading.spot.shortNotAllowed'));
      return;
    }

    const marketPrice = latestKlinesPriceRef.current;
    const entries = prices
      .map((price, index): GridEntry => ({ id: `opt-grid-${Date.now()}-${index}`, price, quantity: getOrderQuantity(price) }))
      .filter(({ quantity }) => parseFloat(quantity) > 0);
    drawGridEntries(entries, symbol, side === 'BUY' ? 'LONG' : 'SHORT');

    for (const [index, { id, price, quantity }] of entries.entries()) {
      try {
        const answer = await submitEntryOrder({
          backendWalletId, symbol, side, price, marketPrice, quantity, reduceOnly: false, marketType, addBackendOrder,
        });
        setOptimisticExecutions((previous) => afterAnswer(previous, id, answer));
        flash(id);
        orderLoadingMapRef.current.delete(id);
      } catch (error) {
        toastError(t('trading.order.failed'), messageOf(error));
        forgetGridEntries(entries.slice(index));
        break;
      }
    }
    manager?.markDirty('overlays');
  }, [backendWalletId, symbol, marketType, getOrderQuantity, addBackendOrder, manager, toastError, t, orderLoadingMapRef, setOptimisticExecutions, latestKlinesPriceRef, flash, drawGridEntries, forgetGridEntries]);

  return { handleLongEntry, handleShortEntry, handleGridConfirm, getOrderQuantity };
};
