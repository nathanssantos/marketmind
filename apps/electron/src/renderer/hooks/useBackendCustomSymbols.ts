import { useCallback } from 'react';
import type { MutationHandle, RouterOutputs } from '../services/trpc';
import { trpc } from '../utils/trpc';

const CUSTOM_SYMBOLS_STALE_TIME_MS = 300_000;

export interface BackendCustomSymbols {
  customSymbols: { data: RouterOutputs['customSymbol']['list'] | undefined };
  createCustomSymbol: Pick<MutationHandle<'customSymbol', 'create'>, 'mutateAsync' | 'isPending'>;
  deleteCustomSymbol: { mutateAsync: (id: number) => Promise<RouterOutputs['customSymbol']['delete']>; isPending: boolean };
  rebalanceCustomSymbol: { mutateAsync: (id: number) => Promise<RouterOutputs['customSymbol']['rebalance']>; isPending: boolean };
}

export const useBackendCustomSymbols = (): BackendCustomSymbols => {
  const utils = trpc.useUtils();
  const refreshList = { onSuccess: () => utils.customSymbol.list.invalidate() };

  const customSymbols = trpc.customSymbol.list.useQuery(undefined, {
    staleTime: CUSTOM_SYMBOLS_STALE_TIME_MS,
    retry: 1,
  });

  const createCustomSymbol = trpc.customSymbol.create.useMutation(refreshList);
  const { mutateAsync: sendDelete, isPending: isDeleting } = trpc.customSymbol.delete.useMutation(refreshList);
  const { mutateAsync: sendRebalance, isPending: isRebalancing } = trpc.customSymbol.rebalance.useMutation(refreshList);

  return {
    customSymbols,
    createCustomSymbol,
    deleteCustomSymbol: { mutateAsync: useCallback((id) => sendDelete({ id }), [sendDelete]), isPending: isDeleting },
    rebalanceCustomSymbol: {
      mutateAsync: useCallback((id) => sendRebalance({ id }), [sendRebalance]),
      isPending: isRebalancing,
    },
  };
};
