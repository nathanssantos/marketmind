import type { MarketType, PositionSide } from '@marketmind/types';
import { totalQuantityOf } from '@renderer/components/Trading/entriesClosedTogether';
import type { useBackendTradingMutations } from '@renderer/hooks/useBackendTradingMutations';
import { useOrderQuantity } from '@renderer/hooks/useOrderQuantity';
import { useToast } from '@renderer/hooks/useToast';
import { sizeAgainstPosition, type SizedOrder } from '@renderer/utils/sizeAgainstPosition';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { OrderPreview } from './chartInteractionTypes';
import { createOptimisticEntry, submitEntryOrder } from './chartOrderHelpers';
import { openPositionsReducedBy } from './positionReducedByEntry';
import { afterAnswer } from './unconfirmedEntries';
import type { OrderActivity } from './useOrderActivity';
import type { UseChartTradingActionsProps } from './useChartTradingActions';

const DEFAULT_MARKET_TYPE: MarketType = 'FUTURES';
const REDUCTION_TEXTS = { LONG: 'chart.entryPreview.reducesShort', SHORT: 'chart.entryPreview.reducesLong' } as const;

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
  reduceOnly?: boolean;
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
  describeEntry: (preview: OrderPreview) => string | null;
  getOrderQuantity: (price: number) => string;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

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
  const { getQuantity: getOrderQuantity, getShareOfHolding, stepSize, isReady, notReadyReason } = useOrderQuantity(symbol, marketType);
  const isSpot = marketType === 'SPOT';

  const sizeEntry = useCallback((side: PositionSide, price: number): SizedOrder => {
    const reduced = symbol ? openPositionsReducedBy(backendExecutions, { symbol, side }) : [];
    if (reduced.length === 0) return { quantity: getOrderQuantity(price), effect: 'OPEN' };
    const held = parseFloat(totalQuantityOf(reduced));
    return sizeAgainstPosition(isSpot ? getShareOfHolding(held) : getOrderQuantity(price), held, stepSize);
  }, [symbol, backendExecutions, getOrderQuantity, getShareOfHolding, isSpot, stepSize]);

  const describeEntry = useCallback(({ type, price }: OrderPreview): string | null => {
    const side = type === 'long' ? 'LONG' : 'SHORT';
    const { effect } = sizeEntry(side, price);
    if (effect === 'OPEN') return null;
    return effect === 'REDUCE' ? t(REDUCTION_TEXTS[side]) : t(`chart.quickTrade.effectLabel.${effect}`);
  }, [sizeEntry, t]);

  const submitEntry = useCallback(async ({ side, price, quantity, reduceOnly }: EntryRequest): Promise<void> => {
    if (!backendWalletId || !symbol) return;
    const marketPrice = latestKlinesPriceRef.current;
    const optimisticId = createOptimisticEntry({
      symbol,
      side,
      price,
      marketType,
      quantity,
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
        ...(reduceOnly ? { reduceOnly } : {}),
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

    await submitEntry({ side: 'LONG', price, quantity: sizeEntry('LONG', price).quantity });
  }, [backendWalletId, symbol, isReady, notReadyReason, sizeEntry, submitEntry, warning, toastError, t]);

  const handleShortEntry = useCallback(async (price: number): Promise<void> => {
    if (!backendWalletId) { warning(t('trading.ticket.noWallet')); return; }
    if (!symbol) return;

    const { quantity, effect } = sizeEntry('SHORT', price);
    if (isSpot && effect === 'OPEN') {
      toastError(t('trading.spot.shortNotAllowed'));
      return;
    }
    if (!isSpot && !isReady) {
      toastError(notReadyReason ?? t('chart.quickTrade.invalidQuantityError'));
      return;
    }

    await submitEntry({ side: 'SHORT', price, quantity, reduceOnly: isSpot });
  }, [backendWalletId, symbol, isSpot, isReady, notReadyReason, sizeEntry, submitEntry, warning, toastError, t]);

  const drawGridEntries = useCallback((entries: GridEntry[], gridSymbol: string, side: PositionSide): void => {
    const rowIdsBefore = new Set(allExecutions.map(({ id }) => id));
    for (const entry of entries) {
      createOptimisticEntry({ ...entry, symbol: gridSymbol, side, marketType, rowIdsBefore, setOptimisticExecutions, orderLoadingMapRef, manager });
    }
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

  return { handleLongEntry, handleShortEntry, handleGridConfirm, describeEntry, getOrderQuantity };
};
