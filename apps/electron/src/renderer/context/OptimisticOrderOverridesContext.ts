import { createContext, useContext, type RefObject } from 'react';
import type { BackendExecution } from '@renderer/components/Chart/useOrderLinesRenderer';

export type ExecutionPatches = Partial<Pick<BackendExecution, 'stopLoss' | 'takeProfit' | 'entryPrice' | 'status'>>;

export interface OptimisticOverride {
  patches: ExecutionPatches;
  previousValues: ExecutionPatches;
}

export interface OptimisticOrderOverrides {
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

export const OptimisticOrderOverridesContext = createContext<OptimisticOrderOverrides | null>(null);

export function useOptimisticOrderOverrides(): OptimisticOrderOverrides {
  const ctx = useContext(OptimisticOrderOverridesContext);
  if (!ctx) {
    throw new Error(
      'useOptimisticOrderOverrides must be used inside OptimisticOrderOverridesProvider',
    );
  }
  return ctx;
}
