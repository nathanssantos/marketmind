import type { MarketType } from '@marketmind/types';
import { useOptimisticOrderOverrides } from '@renderer/context/OptimisticOrderOverridesContext';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useBackendAutoTrading } from '@renderer/hooks/useBackendAutoTrading';
import type { useOrphanOrders } from '@renderer/hooks/useOrphanOrders';
import { isBinanceSpotAccount } from '@renderer/utils/walletKind';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BackendExecution, TrailingStopLine } from '../orderLineTypes';
import { resolveTrailingStopLines } from '../trailingStopLines';
import {
  executionOfRestingOrder,
  executionOfRow,
  isHiddenByPatch,
  arePatchesSettled,
  withPatches,
  type ActiveExecutionRow,
} from './tradeRows';
import { withoutConfirmed, type LiveRow, type UnconfirmedEntry } from './unconfirmedEntries';
import { useChartTradingQueries } from './useChartTradingQueries';
import { useKeptRows, type KeptRows } from './useKeptRows';
import { useOrderFlashesFromSocket } from './useOrderFlashesFromSocket';
import { useUnconfirmedEntriesExpiry } from './useUnconfirmedEntriesExpiry';

export interface UseChartTradingDataProps {
  symbol?: string;
  marketType?: MarketType;
}

type SharedOverrides = ReturnType<typeof useOptimisticOrderOverrides>;

export interface ChartTradingData extends Pick<
  SharedOverrides,
  'applyOptimistic' | 'clearOptimistic' | 'blockOrderId' | 'unblockOrderId'
>, Omit<KeptRows, 'closingRows' | 'cancellingIds'>, Pick<ReturnType<typeof useOrphanOrders>, 'exchangeOpenOrders' | 'exchangeAlgoOrders'> {
  activeWallet: ReturnType<typeof useActiveWallet>['activeWallet'];
  backendWalletId: string | undefined;
  hasTradingEnabled: boolean;
  backendExecutions: ActiveExecutionRow[] | undefined;
  allExecutions: BackendExecution[];
  trailingStopLines: TrailingStopLine[];
  watcherStatus: ReturnType<typeof useBackendAutoTrading>['watcherStatus'];
  setOptimisticExecutions: Dispatch<SetStateAction<UnconfirmedEntry[]>>;
  orderLoadingMapRef: RefObject<Map<string, number>>;
  orderFlashMapRef: RefObject<Map<string, number>>;
  symbolFiltersData: { tickSize: number } | undefined;
}

export const useChartTradingData = ({
  symbol,
  marketType,
}: UseChartTradingDataProps): ChartTradingData => {
  const { activeWallet } = useActiveWallet();
  const backendWalletId = activeWallet?.id;
  const hasTradingEnabled = Boolean(backendWalletId);
  const chartMarketType = marketType ?? 'FUTURES';

  const [optimisticExecutions, setOptimisticExecutions] = useState<UnconfirmedEntry[]>([]);
  const orderLoadingMapRef = useRef<Map<string, number>>(new Map());
  const orderFlashMapRef = useRef<Map<string, number>>(new Map());
  const { closingRows, cancellingIds, ...rowKeeping } = useKeptRows();

  const {
    patchesByExecution,
    dropSettledPatches,
    applyOptimistic,
    clearOptimistic,
    hiddenOrderIds,
    blockOrderId,
    unblockOrderId,
  } = useOptimisticOrderOverrides();

  const { watcherStatus } = useBackendAutoTrading(backendWalletId ?? '');

  const {
    backendExecutions, orphanOrders, trackedOrders, exchangeOpenOrders, exchangeAlgoOrders,
    symbolTrailingConfig, walletAutoTradingConfig, tradingProfiles, symbolFiltersData,
  } = useChartTradingQueries({ walletId: backendWalletId, symbol, marketType: chartMarketType });

  const filteredBackendExecutions = useMemo((): BackendExecution[] => {
    if (!backendExecutions || !symbol) return [];
    return backendExecutions
      .filter((row) => row.symbol === symbol && (row.marketType ?? 'FUTURES') === chartMarketType)
      .map(executionOfRow);
  }, [backendExecutions, symbol, chartMarketType]);

  const orderMarketType: MarketType = isBinanceSpotAccount(activeWallet) ? 'SPOT' : 'FUTURES';
  const areOrdersOfThisMarket = orderMarketType === chartMarketType;

  const restingOrderExecutions = useMemo((): BackendExecution[] => {
    if (!areOrdersOfThisMarket) return [];
    return [...orphanOrders, ...trackedOrders]
      .filter(({ exchangeOrderId }) => !hiddenOrderIds.has(exchangeOrderId))
      .map((order) => executionOfRestingOrder(order, orderMarketType));
  }, [orphanOrders, trackedOrders, areOrdersOfThisMarket, orderMarketType, hiddenOrderIds]);

  const tickSize = symbolFiltersData?.tickSize ?? 0;
  const liveRows = useMemo((): LiveRow[] => {
    const entryOrderIds = new Map(backendExecutions?.map(({ id, entryOrderId }) => [id, entryOrderId]));
    const executions = filteredBackendExecutions.map((row) => ({ ...row, entryOrderId: entryOrderIds.get(row.id) }));
    return [...executions, ...restingOrderExecutions];
  }, [backendExecutions, filteredBackendExecutions, restingOrderExecutions]);

  const allExecutions = useMemo((): BackendExecution[] => {
    const unconfirmed = withoutConfirmed(optimisticExecutions, liveRows, tickSize).filter((entry) => entry.symbol === symbol);
    const storedIds = new Set(filteredBackendExecutions.map(({ id }) => id));
    const closing = [...closingRows.values()].filter(({ id }) => !storedIds.has(id));
    return [...filteredBackendExecutions, ...unconfirmed, ...restingOrderExecutions, ...closing]
      .filter(({ id }) => cancellingIds.has(id) || !isHiddenByPatch(patchesByExecution.get(id)))
      .map((row) => withPatches(row, patchesByExecution.get(row.id)));
  }, [filteredBackendExecutions, optimisticExecutions, symbol, restingOrderExecutions, liveRows, tickSize, patchesByExecution, closingRows, cancellingIds]);

  const trailingStopLines = useMemo(
    (): TrailingStopLine[] => resolveTrailingStopLines({
      executions: allExecutions,
      symbolConfig: symbolTrailingConfig,
      walletConfig: walletAutoTradingConfig,
      profiles: tradingProfiles,
    }),
    [allExecutions, symbolTrailingConfig, walletAutoTradingConfig, tradingProfiles],
  );

  useEffect(() => {
    if (!backendExecutions) return;
    const rowsOfEverySymbol = [...backendExecutions, ...restingOrderExecutions];
    dropSettledPatches((id, patches) => arePatchesSettled(id, patches, rowsOfEverySymbol));
  }, [backendExecutions, restingOrderExecutions, dropSettledPatches]);

  useOrderFlashesFromSocket({
    isEnabled: hasTradingEnabled,
    executions: filteredBackendExecutions,
    orderFlashMapRef,
    keepClosingRow: rowKeeping.keepClosingRow,
    releaseClosingRow: rowKeeping.releaseClosingRow,
  });

  useUnconfirmedEntriesExpiry({
    entries: optimisticExecutions,
    setEntries: setOptimisticExecutions,
    liveRows,
    tickSize,
    orderLoadingMapRef,
  });

  return {
    activeWallet,
    backendWalletId,
    hasTradingEnabled,
    backendExecutions,
    allExecutions,
    trailingStopLines,
    watcherStatus,
    setOptimisticExecutions,
    orderLoadingMapRef,
    orderFlashMapRef,
    ...rowKeeping,
    applyOptimistic,
    clearOptimistic,
    blockOrderId,
    unblockOrderId,
    symbolFiltersData,
    exchangeOpenOrders,
    exchangeAlgoOrders,
  };
};
