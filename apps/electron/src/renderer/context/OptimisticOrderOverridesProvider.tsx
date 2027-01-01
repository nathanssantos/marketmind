import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import {
  OptimisticOrderOverridesContext,
  type ExecutionPatches,
  type OptimisticOrderOverrides,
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
  const [patchesByExecution, setPatchesByExecution] = useState<ReadonlyMap<string, ExecutionPatches>>(new Map());
  const { hiddenOrderIds, hideOrder, showOrder } = useHiddenOrderIds();
  const expiryTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const expiryTimers = expiryTimersRef.current;
    return () => expiryTimers.forEach((timer) => clearTimeout(timer));
  }, []);

  const dropSettledPatches = useCallback<OptimisticOrderOverrides['dropSettledPatches']>((isSettled) => {
    setPatchesByExecution((current) => {
      const left = [...current].filter(([id, patches]) => !isSettled(id, patches));
      return left.length === current.size ? current : new Map(left);
    });
  }, []);

  const applyOptimistic = useCallback<OptimisticOrderOverrides['applyOptimistic']>((id, patches) => {
    setPatchesByExecution((current) => new Map(current).set(id, { ...current.get(id), ...patches }));
    clearTimeout(expiryTimersRef.current.get(id));
    expiryTimersRef.current.set(id, setTimeout(() => {
      expiryTimersRef.current.delete(id);
      dropSettledPatches((expiredId) => expiredId === id);
    }, LONGEST_OVERRIDE_MS));
  }, [dropSettledPatches]);

  const clearOptimistic = useCallback<OptimisticOrderOverrides['clearOptimistic']>((id, expectedPatches, confirmedPatches) => {
    setPatchesByExecution((current) => {
      const applied = current.get(id);
      if (!applied) return current;
      const patches = { ...confirmedPatches, ...patchesLeftAfter(applied, expectedPatches ?? applied) };
      const next = new Map(current);
      if (Object.keys(patches).length > 0) next.set(id, patches);
      else next.delete(id);
      return next;
    });
  }, []);

  const value = useMemo<OptimisticOrderOverrides>(
    () => ({
      patchesByExecution,
      dropSettledPatches,
      applyOptimistic,
      clearOptimistic,
      hiddenOrderIds,
      blockOrderId: hideOrder,
      unblockOrderId: showOrder,
    }),
    [patchesByExecution, dropSettledPatches, applyOptimistic, clearOptimistic, hiddenOrderIds, hideOrder, showOrder],
  );

  return (
    <OptimisticOrderOverridesContext.Provider value={value}>
      {children}
    </OptimisticOrderOverridesContext.Provider>
  );
}
