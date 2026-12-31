import { createContext, useContext } from 'react';
import type { BackendExecution } from '@renderer/components/Chart/orderLineTypes';

export type ExecutionPatches = Partial<Pick<BackendExecution, 'stopLoss' | 'takeProfit' | 'entryPrice' | 'status'>>;

export interface OptimisticOrderOverrides {
  patchesByExecution: ReadonlyMap<string, ExecutionPatches>;
  dropSettledPatches: (isSettled: (id: string, patches: ExecutionPatches) => boolean) => void;
  applyOptimistic: (id: string, patches: ExecutionPatches) => void;
  clearOptimistic: (id: string, expectedPatches?: ExecutionPatches, confirmedPatches?: ExecutionPatches) => void;
  hiddenOrderIds: ReadonlySet<string>;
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
