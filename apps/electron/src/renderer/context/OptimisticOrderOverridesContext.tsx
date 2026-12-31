import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { BackendExecution } from '@renderer/components/Chart/useOrderLinesRenderer';
import { useHiddenOrderIds } from './useHiddenOrderIds';

const LONGEST_OVERRIDE_MS = 30_000;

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
