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
  isHiddenByOverride,
  isOverrideSettled,
  withOverride,
  type ActiveExecutionRow,
} from './tradeRows';
import { withoutConfirmed, type LiveRow, type UnconfirmedEntry } from './unconfirmedEntries';
import { useChartTradingQueries } from './useChartTradingQueries';
import { useOrderFlashesFromSocket } from './useOrderFlashesFromSocket';
import { useUnconfirmedEntriesExpiry } from './useUnconfirmedEntriesExpiry';

export interface UseChartTradingDataProps {
  symbol?: string;
  marketType?: MarketType;
}

type SharedOverrides = ReturnType<typeof useOptimisticOrderOverrides>;

export interface ChartTradingData extends Pick<
  SharedOverrides,
  'optimisticOverridesRef' | 'applyOptimistic' | 'clearOptimistic' | 'blockOrderId' | 'unblockOrderId'
>, Pick<ReturnType<typeof useOrphanOrders>, 'exchangeOpenOrders' | 'exchangeAlgoOrders'> {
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
  closingSnapshotsRef: RefObject<Map<string, BackendExecution>>;
  setClosingVersion: Dispatch<SetStateAction<number>>;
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
  const closingSnapshotsRef = useRef<Map<string, BackendExecution>>(new Map());
  const [closingVersion, setClosingVersion] = useState(0);

  const {
    optimisticOverridesRef,
    overrideVersion,
    bumpOverrideVersion,
    applyOptimistic,
    clearOptimistic,
    pendingCancelOrderIdsRef,
    pendingCancelVersion,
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

  const blockedOrders = useMemo(
    () => ({ version: pendingCancelVersion, idsRef: pendingCancelOrderIdsRef }),
    [pendingCancelVersion, pendingCancelOrderIdsRef],
  );
  const closingSnapshots = useMemo(() => ({ version: closingVersion, byIdRef: closingSnapshotsRef }), [closingVersion]);
  const optimisticOverrides = useMemo(
    () => ({ version: overrideVersion, byIdRef: optimisticOverridesRef }),
    [overrideVersion, optimisticOverridesRef],
  );

  const restingOrderExecutions = useMemo((): BackendExecution[] => {
    if (!areOrdersOfThisMarket) return [];
    return [...orphanOrders, ...trackedOrders]
      .filter(({ exchangeOrderId }) => !blockedOrders.idsRef.current.has(exchangeOrderId))
      .map((order) => executionOfRestingOrder(order, orderMarketType));
  }, [orphanOrders, trackedOrders, areOrdersOfThisMarket, orderMarketType, blockedOrders]);

  const tickSize = symbolFiltersData?.tickSize ?? 0;
  const liveRows = useMemo((): LiveRow[] => {
    const entryOrderIds = new Map(backendExecutions?.map(({ id, entryOrderId }) => [id, entryOrderId]));
    const executions = filteredBackendExecutions.map((row) => ({ ...row, entryOrderId: entryOrderIds.get(row.id) }));
    return [...executions, ...restingOrderExecutions];
  }, [backendExecutions, filteredBackendExecutions, restingOrderExecutions]);

  const allExecutions = useMemo((): BackendExecution[] => {
    const storedIds = new Set(filteredBackendExecutions.map(({ id }) => id));
    const unconfirmed = withoutConfirmed(optimisticExecutions, liveRows, tickSize).filter((entry) => entry.symbol === symbol);
    const closing = [...closingSnapshots.byIdRef.current].filter(([id]) => !storedIds.has(id)).map(([, snapshot]) => snapshot);
    const merged = [...filteredBackendExecutions, ...unconfirmed, ...restingOrderExecutions, ...closing];

    const overrides = optimisticOverrides.byIdRef.current;
    if (overrides.size === 0) return merged;
    return merged
      .filter(({ id }) => orderLoadingMapRef.current.has(id) || !isHiddenByOverride(overrides.get(id)))
      .map((row) => withOverride(row, overrides.get(row.id)));
  }, [filteredBackendExecutions, optimisticExecutions, symbol, restingOrderExecutions, liveRows, tickSize, optimisticOverrides, closingSnapshots]);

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
    const overrides = optimisticOverridesRef.current;
    if (overrides.size === 0 || !backendExecutions) return;
    const rowsOfEverySymbol = [...backendExecutions, ...restingOrderExecutions];
    const settledIds = [...overrides].filter(([id, override]) => isOverrideSettled(id, override, rowsOfEverySymbol)).map(([id]) => id);
    for (const id of settledIds) overrides.delete(id);
    if (settledIds.length > 0) bumpOverrideVersion();
  }, [backendExecutions, restingOrderExecutions, bumpOverrideVersion, optimisticOverridesRef]);

  useOrderFlashesFromSocket({
    isEnabled: hasTradingEnabled,
    executions: filteredBackendExecutions,
    orderFlashMapRef,
    closingSnapshotsRef,
    setClosingVersion,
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
    closingSnapshotsRef,
    setClosingVersion,
    optimisticOverridesRef,
    applyOptimistic,
    clearOptimistic,
    blockOrderId,
    unblockOrderId,
    symbolFiltersData,
    exchangeOpenOrders,
    exchangeAlgoOrders,
  };
};
