import type { MarketType } from '@marketmind/types';
import { ORDER_FLOW_DEFAULTS } from '@marketmind/types';
import { useOptimisticOrderOverrides } from '@renderer/context/OptimisticOrderOverridesContext';
import { useSymbolStreamSubscription } from '@renderer/hooks/socket';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useBackendAutoTrading } from '@renderer/hooks/useBackendAutoTrading';
import { useIndicatorVisibility } from '@renderer/hooks/useIndicatorVisibility';
import { useOrphanOrders } from '@renderer/hooks/useOrphanOrders';
import { usePollingInterval } from '@renderer/hooks/usePollingInterval';
import { trpc } from '@renderer/utils/trpc';
import { isBinanceSpotAccount } from '@renderer/utils/walletKind';
import { QUERY_CONFIG } from '@shared/constants/queryConfig';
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
import { useOrderFlashesFromSocket } from './useOrderFlashesFromSocket';
import { useUnconfirmedEntriesExpiry } from './useUnconfirmedEntriesExpiry';

const SYMBOL_FILTERS_STALE_TIME_MS = 60 * 60 * 1000; // 1 h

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
  needsOrderFlowMetrics: boolean;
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

  const executionPolling = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL, { wsBacked: true });
  const configPolling = usePollingInterval(QUERY_CONFIG.REFETCH_INTERVAL.NORMAL, { wsBacked: true });

  const { data: backendExecutions } = trpc.autoTrading.getActiveExecutions.useQuery(
    { walletId: backendWalletId ?? '' },
    {
      enabled: hasTradingEnabled && Boolean(symbol),
      refetchInterval: executionPolling,
      staleTime: QUERY_CONFIG.STALE_TIME.FAST,
    }
  );

  const { orphanOrders, trackedOrders, exchangeOpenOrders, exchangeAlgoOrders } = useOrphanOrders(
    backendWalletId ?? '',
    backendExecutions ?? [],
    symbol,
  );

  const { data: symbolTrailingConfig } = trpc.trading.getSymbolTrailingConfig.useQuery(
    { walletId: backendWalletId ?? '', symbol: symbol ?? '' },
    { enabled: hasTradingEnabled && Boolean(symbol), refetchInterval: configPolling, staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM }
  );

  const { data: walletAutoTradingConfig } = trpc.autoTrading.getConfig.useQuery(
    { walletId: backendWalletId ?? '' },
    { enabled: hasTradingEnabled, refetchInterval: configPolling, staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM }
  );

  const { data: tradingProfiles } = trpc.tradingProfiles.list.useQuery(undefined, {
    enabled: backendExecutions?.some(({ profileId }) => profileId) ?? false,
    refetchInterval: configPolling,
    staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM,
  });

  const { data: symbolFiltersData } = trpc.trading.getSymbolFilters.useQuery(
    { symbol: symbol ?? '', marketType: chartMarketType },
    { enabled: Boolean(symbol), staleTime: SYMBOL_FILTERS_STALE_TIME_MS }
  );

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

  const { needsOrderFlowMetrics, needsVolumeProfile } = useIndicatorVisibility();

  useSymbolStreamSubscription('orderFlowMetrics', needsVolumeProfile ? symbol : undefined);

  trpc.orderFlow.getVolumeProfile.useQuery(
    { symbol: symbol ?? '' },
    { enabled: needsVolumeProfile && Boolean(symbol), refetchInterval: ORDER_FLOW_DEFAULTS.BOOK_SNAPSHOT_INTERVAL_MS },
  );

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
    needsOrderFlowMetrics,
  };
};
