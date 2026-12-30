import type { MarketType, PositionClosedPayload } from '@marketmind/types';
import { ORDER_FLOW_DEFAULTS } from '@marketmind/types';
import { useBackendAutoTrading } from '@renderer/hooks/useBackendAutoTrading';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { useOrphanOrders } from '@renderer/hooks/useOrphanOrders';
import { usePollingInterval } from '@renderer/hooks/usePollingInterval';
import { useIndicatorVisibility } from '@renderer/hooks/useIndicatorVisibility';
import { useSocketEvent, useSymbolStreamSubscription } from '@renderer/hooks/socket';
import { trpc } from '@renderer/utils/trpc';
import { isBinanceSpotAccount } from '@renderer/utils/walletKind';
import { QUERY_CONFIG } from '@shared/constants/queryConfig';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BackendExecution, TrailingStopLine } from '../useOrderLinesRenderer';
import { resolveTrailingStopLines } from '../trailingStopLines';
import { parseCloseTarget } from './closeOrderTargetParser';
import { withoutConfirmed, type LiveRow, type UnconfirmedEntry } from './unconfirmedEntries';
import {
  useOptimisticOrderOverrides,
  type OptimisticOverride,
} from '@renderer/context/OptimisticOrderOverridesContext';

// Pre-confirmation TTL for newly-created entries (shown before the
// server returns the real exec). The drag-to-move flow does
// cancel + create + REST refetch on Binance. The 15s bump from #612
// Phase 4 covered the WS-silent era where the new order took 30s
// (REST sync) to surface; with the WS now firing `position:update`
// in ms, 7s is plenty for the cancel→create round-trip on a healthy
// Binance link. The loading-flag override keeps the row alive past
// TTL while the mutation is in flight regardless.
const OPTIMISTIC_ENTRY_TTL_MS = 7_000;

export interface UseChartTradingDataProps {
  symbol?: string;
  marketType?: MarketType;
}

export const useChartTradingData = ({
  symbol,
  marketType,
}: UseChartTradingDataProps) => {
  const { activeWallet } = useActiveWallet();
  const backendWalletId = activeWallet?.id;
  const hasTradingEnabled = !!backendWalletId;

  const [optimisticExecutions, setOptimisticExecutions] = useState<UnconfirmedEntry[]>([]);
  const orderLoadingMapRef = useRef<Map<string, number>>(new Map());
  const orderFlashMapRef = useRef<Map<string, number>>(new Map());
  const closingSnapshotsRef = useRef<Map<string, BackendExecution>>(new Map());
  const [closingVersion, setClosingVersion] = useState(0);
  const [expiryCheck, setExpiryCheck] = useState(0);

  // Optimistic SL/TP/entryPrice overrides live in a shared context now —
  // a drag on one chart panel needs to paint the new value on every
  // sibling chart in the same render frame, not just the chart that
  // dispatched the mutation.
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

  // WS-backed: position:update / position:closed events from
  // RealtimeTradingSyncContext patch the execution caches in the same
  // render frame as the event. Polling only fires while WS is dropped.
  const executionPolling = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL, { wsBacked: true });
  // WS-backed via mutation invalidation: trailing-config / autoTrading-
  // config only change through user mutations (each invalidates on
  // success). No periodic poll needed while WS is up.
  const configPolling = usePollingInterval(QUERY_CONFIG.REFETCH_INTERVAL.NORMAL, { wsBacked: true });

  const { data: backendExecutions } = trpc.autoTrading.getActiveExecutions.useQuery(
    { walletId: backendWalletId ?? '' },
    {
      enabled: !!backendWalletId && !!symbol,
      refetchInterval: executionPolling,
      staleTime: QUERY_CONFIG.STALE_TIME.FAST,
    }
  );

  const { orphanOrders: orphanOrdersRaw, trackedOrders: trackedOrdersRaw, exchangeOpenOrders, exchangeAlgoOrders } = useOrphanOrders(
    backendWalletId ?? '',
    backendExecutions ?? [],
    symbol,
  );

  const { data: symbolTrailingConfig } = trpc.trading.getSymbolTrailingConfig.useQuery(
    { walletId: backendWalletId ?? '', symbol: symbol ?? '' },
    { enabled: !!backendWalletId && !!symbol, refetchInterval: configPolling, staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM }
  );

  const { data: walletAutoTradingConfig } = trpc.autoTrading.getConfig.useQuery(
    { walletId: backendWalletId ?? '' },
    { enabled: !!backendWalletId, refetchInterval: configPolling, staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM }
  );

  const { data: tradingProfiles } = trpc.tradingProfiles.list.useQuery(undefined, {
    enabled: backendExecutions?.some(({ profileId }) => profileId) ?? false,
    refetchInterval: configPolling,
    staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM,
  });

  const { data: symbolFiltersData } = trpc.trading.getSymbolFilters.useQuery(
    { symbol: symbol!, marketType: marketType ?? 'FUTURES' },
    { enabled: !!symbol, staleTime: 60 * 60 * 1000 }
  );

  const filteredBackendExecutions = useMemo((): BackendExecution[] => {
    if (!backendExecutions || !symbol) return [];
    const currentMarketType = marketType ?? 'FUTURES';
    return backendExecutions
      .filter(exec => exec.symbol === symbol && (exec.marketType ?? 'FUTURES') === currentMarketType)
      .map(exec => ({
        id: exec.id,
        symbol: exec.symbol,
        side: exec.side,
        entryPrice: exec.entryPrice,
        quantity: exec.quantity,
        stopLoss: exec.stopLoss,
        takeProfit: exec.takeProfit,
        status: exec.status,
        setupType: exec.setupType,
        profileId: exec.profileId,
        marketType: exec.marketType,
        openedAt: exec.openedAt,
        triggerKlineOpenTime: exec.triggerKlineOpenTime,
        fibonacciProjection: exec.fibonacciProjection ? JSON.parse(exec.fibonacciProjection) : null,
        leverage: exec.leverage ?? 1,
        liquidationPrice: exec.liquidationPrice,
        breakevenPrice: exec.breakevenPrice,
        entryFee: exec.entryFee,
        commissionAsset: exec.commissionAsset,
        accumulatedFunding: exec.accumulatedFunding,
      }));
  }, [backendExecutions, symbol, marketType]);

  // Drop orphan/tracked entries whose Binance orderId is currently
  // block-listed by an in-flight drag-to-move mutation. The block list
  // survives concurrent refetches that would otherwise re-surface the
  // old order as a phantom line at the origin price during the
  // cancel+create round-trip. See pendingCancelOrderIds in
  // OptimisticOrderOverridesContext.
  const blockedOrderIds = pendingCancelOrderIdsRef.current;

  const orderMarketType: MarketType = isBinanceSpotAccount(activeWallet) ? 'SPOT' : 'FUTURES';
  const areOrdersOfThisMarket = orderMarketType === (marketType ?? 'FUTURES');

  const orphanOrderExecutions = useMemo((): BackendExecution[] =>
    orphanOrdersRaw
      .filter((o) => areOrdersOfThisMarket && !blockedOrderIds.has(o.exchangeOrderId))
      .map((o) => ({
        id: o.id,
        symbol: o.symbol,
        side: o.side === 'BUY' ? 'LONG' as const : 'SHORT' as const,
        entryPrice: o.price,
        quantity: o.quantity,
        stopLoss: null,
        takeProfit: null,
        status: 'pending' as const,
        setupType: null,
        marketType: orderMarketType,
        openedAt: o.createdAt,
        entryOrderType: o.type as BackendExecution['entryOrderType'],
      })),
    [orphanOrdersRaw, areOrdersOfThisMarket, orderMarketType, blockedOrderIds, pendingCancelVersion]
  );

  const trackedOrderExecutions = useMemo((): BackendExecution[] =>
    trackedOrdersRaw
      .filter((o) => areOrdersOfThisMarket && !blockedOrderIds.has(o.exchangeOrderId))
      .map((o) => ({
        id: o.id,
        symbol: o.symbol,
        side: o.side === 'BUY' ? 'LONG' as const : 'SHORT' as const,
        entryPrice: o.price,
        quantity: o.quantity,
        stopLoss: null,
        takeProfit: null,
        status: 'pending' as const,
        setupType: null,
        marketType: orderMarketType,
        openedAt: o.createdAt,
        entryOrderType: o.type as BackendExecution['entryOrderType'],
      })),
    [trackedOrdersRaw, areOrdersOfThisMarket, orderMarketType, blockedOrderIds, pendingCancelVersion]
  );

  const tickSize = symbolFiltersData?.tickSize ?? 0;
  const liveRows = useMemo((): LiveRow[] => {
    const entryOrderIds = new Map(backendExecutions?.map(({ id, entryOrderId }) => [id, entryOrderId]));
    const executions = filteredBackendExecutions.map((row) => ({ ...row, entryOrderId: entryOrderIds.get(row.id) }));
    return [...executions, ...orphanOrderExecutions, ...trackedOrderExecutions];
  }, [backendExecutions, filteredBackendExecutions, orphanOrderExecutions, trackedOrderExecutions]);

  const allExecutions = useMemo((): BackendExecution[] => {
    const realIds = new Set(filteredBackendExecutions.map(e => e.id));
    const uniqueOptimistic = withoutConfirmed(optimisticExecutions, liveRows, tickSize).filter((entry) => entry.symbol === symbol);
    const merged = [...filteredBackendExecutions, ...uniqueOptimistic, ...orphanOrderExecutions, ...trackedOrderExecutions];
    closingSnapshotsRef.current.forEach((snapshot, id) => {
      if (!realIds.has(id)) merged.push(snapshot);
    });
    const overrides = optimisticOverridesRef.current;
    if (overrides.size === 0) return merged;
    return merged
      .filter(e => {
        const ov = overrides.get(e.id);
        if (!ov) return true;
        if (orderLoadingMapRef.current.has(e.id)) return true;
        return ov.patches.status !== 'cancelled' && ov.patches.status !== 'closed';
      })
      .map(e => {
        const ov = overrides.get(e.id);
        if (!ov) return e;
        const { entryPrice, ...patches } = ov.patches;
        return { ...e, ...patches, ...(entryPrice && e.status === 'pending' ? { entryPrice } : {}) };
      });
  }, [filteredBackendExecutions, optimisticExecutions, symbol, orphanOrderExecutions, trackedOrderExecutions, liveRows, tickSize, overrideVersion, closingVersion]);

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
    let changed = false;
    const rowsOfEverySymbol = [...backendExecutions, ...orphanOrderExecutions, ...trackedOrderExecutions];
    for (const [id, ov] of overrides) {
      const serverExec = rowsOfEverySymbol.find(e => e.id === id);
      if (!serverExec && parseCloseTarget(id).kind === 'exchange') continue;
      // 2. Server no longer lists the entry — for status='cancelled' /
      //    'closed' patches this means the cancel/close completed; the
      //    override is now moot and would just take memory. Delete.
      //    (For other patches like entryPrice/stopLoss/takeProfit, a
      //    missing server entry is an edge case — also safe to delete.)
      if (!serverExec) {
        overrides.delete(id);
        changed = true;
        continue;
      }
      // 3. Server already reflects every patched field — override is
      //    redundant.
      const patchKeys = Object.keys(ov.patches) as (keyof OptimisticOverride['patches'])[];
      const serverMatches = patchKeys.every(k => {
        const patchVal = ov.patches[k];
        const serverVal = serverExec[k];
        if (patchVal === null || patchVal === undefined) return serverVal === null || serverVal === undefined;
        return String(serverVal) === String(patchVal) || Number(serverVal) === Number(patchVal);
      });
      if (serverMatches) {
        overrides.delete(id);
        changed = true;
      }
      // 4. Otherwise: server still has the entry with the OLD state. Keep
      //    the override so the user's optimistic intent stays on screen
      //    until the server catches up (or the hard cap fires).
    }
    if (changed) bumpOverrideVersion();
  }, [backendExecutions, orphanOrderExecutions, trackedOrderExecutions, bumpOverrideVersion, optimisticOverridesRef]);

  // Snapshot the closing position so the chart can play the
  // "line fades out + flash" animation for ~800 ms even if the query
  // cache reconciles faster. RealtimeTradingSyncContext has already
  // patched the cache to status='closed' synchronously by the time this
  // fires — we just hold a snapshot for the visual.
  useSocketEvent('position:closed', (data: PositionClosedPayload) => {
    if (!backendWalletId) return;
    const exec = filteredBackendExecutions.find((e) => e.id === data.positionId);
    if (!exec) return;
    closingSnapshotsRef.current.set(exec.id, exec);
    orderFlashMapRef.current.set(exec.id, performance.now());
    setClosingVersion((v) => v + 1);
    setTimeout(() => {
      closingSnapshotsRef.current.delete(exec.id);
      setClosingVersion((v) => v + 1);
    }, 800);
  }, !!backendWalletId);

  // Flash animation when SL/TP/entryPrice change. The cache patch itself
  // happens upstream in RealtimeTradingSyncContext (setData on the
  // socket payload) so the chart already re-renders with the new values
  // — this hook only kicks the flash timer so the user sees a visible
  // "I noticed" cue. We still also call applyOptimistic to mark the
  // override as touched so any concurrent user-initiated drag doesn't
  // get clobbered by a stale auto-clear sweep.
  useSocketEvent('position:update', (raw) => {
    if (!backendWalletId) return;
    const data = raw as Partial<BackendExecution> & { id?: string };
    if (!data?.id) return;
    const exec = filteredBackendExecutions.find((e) => e.id === data.id);
    if (!exec) return;
    if (
      data.stopLoss !== undefined ||
      data.takeProfit !== undefined ||
      data.entryPrice !== undefined ||
      data.status !== undefined
    ) {
      orderFlashMapRef.current.set(exec.id, performance.now());
    }
  }, !!backendWalletId);

  useSocketEvent('order:update', (raw) => {
    if (!backendWalletId) return;
    const data = raw as Partial<BackendExecution> & { id?: string };
    if (!data?.id) return;
    const exec = filteredBackendExecutions.find((e) => e.id === data.id);
    if (exec?.status !== 'pending') return;
    if (data.entryPrice !== undefined && data.entryPrice !== exec.entryPrice) {
      orderFlashMapRef.current.set(exec.id, performance.now());
    }
  }, !!backendWalletId);

  useEffect(() => {
    if (optimisticExecutions.length === 0) return;
    const now = Date.now();
    const remaining = withoutConfirmed(optimisticExecutions, liveRows, tickSize).filter(opt => {
      const openedMs = opt.openedAt instanceof Date ? opt.openedAt.getTime() : opt.openedAt ? new Date(opt.openedAt).getTime() : now;
      const isLoading = orderLoadingMapRef.current.has(opt.id);
      // Keep the optimistic alive as long as either:
      //   - the mutation is still in flight (loading flag set), or
      //   - the TTL hasn't expired yet.
      // The user-reported "order disappears on release" hit when the
      // mutation completed (loading cleared) but the cache refetch
      // hadn't yet returned the new exchange order — the prior rule
      // dropped the optimistic, leaving a flicker of nothing.
      return isLoading || now - openedMs <= OPTIMISTIC_ENTRY_TTL_MS;
    });
    if (remaining.length !== optimisticExecutions.length) {
      setOptimisticExecutions(remaining);
      return;
    }
    const nextExpiryMs = Math.min(...remaining.map((opt) =>
      (orderLoadingMapRef.current.has(opt.id) ? now : new Date(opt.openedAt ?? now).getTime()) + OPTIMISTIC_ENTRY_TTL_MS));
    const timer = setTimeout(() => setExpiryCheck((check) => check + 1), nextExpiryMs - now + 1);
    return () => clearTimeout(timer);
  }, [liveRows, tickSize, optimisticExecutions, expiryCheck]);

  const { needsOrderFlowMetrics, needsVolumeProfile } = useIndicatorVisibility();

  useSymbolStreamSubscription('orderFlowMetrics', needsVolumeProfile ? symbol : undefined);

  const { data: volumeProfileData } = trpc.orderFlow.getVolumeProfile.useQuery(
    { symbol: symbol ?? '' },
    { enabled: needsVolumeProfile && !!symbol, refetchInterval: ORDER_FLOW_DEFAULTS.BOOK_SNAPSHOT_INTERVAL_MS },
  );

  return {
    activeWallet,
    backendWalletId,
    hasTradingEnabled,
    backendExecutions,
    allExecutions,
    trailingStopLines,
    watcherStatus,
    optimisticExecutions,
    setOptimisticExecutions,
    orderLoadingMapRef,
    orderFlashMapRef,
    closingSnapshotsRef,
    closingVersion,
    setClosingVersion,
    optimisticOverridesRef,
    overrideVersion,
    applyOptimistic,
    clearOptimistic,
    blockOrderId,
    unblockOrderId,
    symbolFiltersData,
    exchangeOpenOrders,
    exchangeAlgoOrders,
    needsOrderFlowMetrics,
    needsVolumeProfile,
    volumeProfileData,
    symbolTrailingConfig,
  };
};

export type { OptimisticOverride };
