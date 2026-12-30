import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { BackendExecution } from '@renderer/components/Chart/useOrderLinesRenderer';
import { useHiddenOrderIds } from './useHiddenOrderIds';

const LONGEST_OVERRIDE_MS = 30_000;

/**
 * Shared optimistic overrides for SL/TP/entryPrice/status patches.
 *
 * Previously each `useChartTradingData` instance held its own `useRef<Map>`,
 * so a drag-to-modify on one chart panel painted the new value only on
 * THAT chart — sibling chart panels showing the same execution stayed
 * on the old value until the WS `position:update` event patched the
 * canonical tRPC cache (or, worse, until the 30s polling fallback).
 * Visible symptom (user report 2026-05-16): dragged SL on the 1m chart
 * showed `-0.78%`, sibling 5m / 15m charts still rendered `-0.97%`.
 *
 * Lifting the map into a single context-shared Map fixes that — every
 * chart consumer reads/writes the same overrides, so an optimistic
 * patch is visible across every chart in the same render frame as the
 * drag-release. The auto-clear sweep (per-chart, in `useChartTradingData`)
 * still works idempotently: deletions on the shared map bump the same
 * version atom, which re-renders every consumer.
 */

export interface OptimisticOverride {
  patches: Partial<Pick<BackendExecution, 'stopLoss' | 'takeProfit' | 'entryPrice' | 'status'>>;
  previousValues: Partial<Pick<BackendExecution, 'stopLoss' | 'takeProfit' | 'entryPrice' | 'status'>>;
}

interface OptimisticOrderOverridesContextValue {
  optimisticOverridesRef: RefObject<Map<string, OptimisticOverride>>;
  overrideVersion: number;
  bumpOverrideVersion: () => void;
  applyOptimistic: (
    id: string,
    patches: OptimisticOverride['patches'],
    previousValues: OptimisticOverride['previousValues'],
  ) => void;
  clearOptimistic: (
    id: string,
    expectedPatches?: OptimisticOverride['patches'],
    confirmedPatches?: OptimisticOverride['patches'],
  ) => void;
  /**
   * Block-list of exchange orderIds that the chart should ignore from
   * `getOpenOrders` / `getOpenAlgoOrders` even if Binance still lists
   * them. Used during the cancel+create round-trip of a drag-to-move
   * so a concurrent WS-triggered refetch can't re-surface the old
   * order as a phantom line at the origin price.
   */
  pendingCancelOrderIdsRef: RefObject<Set<string>>;
  pendingCancelVersion: number;
  blockOrderId: (orderId: string) => void;
  unblockOrderId: (orderId: string) => void;
}

const OptimisticOrderOverridesContext = createContext<OptimisticOrderOverridesContextValue | null>(null);

export function OptimisticOrderOverridesProvider({ children }: { children: ReactNode }) {
  const optimisticOverridesRef = useRef<Map<string, OptimisticOverride>>(new Map());
  const [overrideVersion, setOverrideVersion] = useState(0);
  const expiryTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const expiryTimers = expiryTimersRef.current;
    return () => expiryTimers.forEach((timer) => clearTimeout(timer));
  }, []);

  const {
    hiddenOrderIdsRef: pendingCancelOrderIdsRef,
    hiddenVersion: pendingCancelVersion,
    hideOrder: blockOrderId,
    showOrder: unblockOrderId,
  } = useHiddenOrderIds();

  const bumpOverrideVersion = useCallback(() => {
    setOverrideVersion((v) => v + 1);
  }, []);

  const applyOptimistic = useCallback<OptimisticOrderOverridesContextValue['applyOptimistic']>(
    (id, patches, previousValues) => {
      const existing = optimisticOverridesRef.current.get(id);
      optimisticOverridesRef.current.set(id, {
        patches: existing ? { ...existing.patches, ...patches } : patches,
        previousValues: existing ? existing.previousValues : previousValues,
      });
      clearTimeout(expiryTimersRef.current.get(id));
      expiryTimersRef.current.set(id, setTimeout(() => {
        expiryTimersRef.current.delete(id);
        if (optimisticOverridesRef.current.delete(id)) setOverrideVersion((v) => v + 1);
      }, LONGEST_OVERRIDE_MS));
      setOverrideVersion((v) => v + 1);
    },
    [],
  );

  const clearOptimistic = useCallback<OptimisticOrderOverridesContextValue['clearOptimistic']>(
    (id, expectedPatches, confirmedPatches) => {
      const current = optimisticOverridesRef.current.get(id);
      if (!current) return;
      const settledPatches = expectedPatches ?? current.patches;
      const left = { ...current.patches };
      for (const field of Object.keys(settledPatches) as (keyof OptimisticOverride['patches'])[]) {
        if (current.patches[field] === settledPatches[field]) delete left[field];
      }
      const patches = { ...confirmedPatches, ...left };
      if (Object.keys(patches).length > 0) optimisticOverridesRef.current.set(id, { ...current, patches });
      else optimisticOverridesRef.current.delete(id);
      setOverrideVersion((v) => v + 1);
    },
    [],
  );

  const value = useMemo<OptimisticOrderOverridesContextValue>(
    () => ({
      optimisticOverridesRef,
      overrideVersion,
      bumpOverrideVersion,
      applyOptimistic,
      clearOptimistic,
      pendingCancelOrderIdsRef,
      pendingCancelVersion,
      blockOrderId,
      unblockOrderId,
    }),
    [overrideVersion, bumpOverrideVersion, applyOptimistic, clearOptimistic, pendingCancelVersion, blockOrderId, unblockOrderId],
  );

  return (
    <OptimisticOrderOverridesContext.Provider value={value}>
      {children}
    </OptimisticOrderOverridesContext.Provider>
  );
}

export function useOptimisticOrderOverrides(): OptimisticOrderOverridesContextValue {
  const ctx = useContext(OptimisticOrderOverridesContext);
  if (!ctx) {
    throw new Error(
      'useOptimisticOrderOverrides must be used inside OptimisticOrderOverridesProvider',
    );
  }
  return ctx;
}
