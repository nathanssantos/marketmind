import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  OptimisticOrderOverridesContext,
  type ExecutionPatches,
  type OptimisticOrderOverrides,
  type OptimisticOverride,
} from './OptimisticOrderOverridesContext';
import { useHiddenOrderIds } from './useHiddenOrderIds';

const LONGEST_OVERRIDE_MS = 30_000;

interface OptimisticOrderOverridesProviderProps {
  children: ReactNode;
}

const patchesLeftAfter = (patches: ExecutionPatches, settled: ExecutionPatches): ExecutionPatches => {
  const isSettled = (field: string): boolean => {
    const name = field as keyof ExecutionPatches;
    return field in settled && patches[name] === settled[name];
  };
  return Object.fromEntries(Object.entries(patches).filter(([field]) => !isSettled(field)));
};

export function OptimisticOrderOverridesProvider({ children }: Readonly<OptimisticOrderOverridesProviderProps>): ReactElement {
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

  const applyOptimistic = useCallback<OptimisticOrderOverrides['applyOptimistic']>(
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

  const clearOptimistic = useCallback<OptimisticOrderOverrides['clearOptimistic']>(
    (id, expectedPatches, confirmedPatches) => {
      const current = optimisticOverridesRef.current.get(id);
      if (!current) return;
      const patches = { ...confirmedPatches, ...patchesLeftAfter(current.patches, expectedPatches ?? current.patches) };
      if (Object.keys(patches).length > 0) optimisticOverridesRef.current.set(id, { ...current, patches });
      else optimisticOverridesRef.current.delete(id);
      setOverrideVersion((v) => v + 1);
    },
    [],
  );

  const value = useMemo<OptimisticOrderOverrides>(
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
    [overrideVersion, bumpOverrideVersion, applyOptimistic, clearOptimistic, pendingCancelOrderIdsRef, pendingCancelVersion, blockOrderId, unblockOrderId],
  );

  return (
    <OptimisticOrderOverridesContext.Provider value={value}>
      {children}
    </OptimisticOrderOverridesContext.Provider>
  );
}
