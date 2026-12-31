import type { IndicatorParamValue } from '@marketmind/trading-core';
import { useIndicatorStore } from '../store/indicatorStore';
import { trpc } from '../utils/trpc';

export const useUserIndicators = () => {
  const utils = trpc.useUtils();
  const invalidate = (): Promise<void> => utils.userIndicators.list.invalidate();

  const list = trpc.userIndicators.list.useQuery(undefined, {
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const create = trpc.userIndicators.create.useMutation({ onSuccess: invalidate });

  const update = trpc.userIndicators.update.useMutation({
    onSuccess: (_, variables) => {
      if (variables.params) {
        const store = useIndicatorStore.getState();
        const params = variables.params as Record<string, IndicatorParamValue>;
        for (const inst of store.instances) {
          if (inst.userIndicatorId !== variables.id) continue;
          store.updateInstance(inst.id, { params: { ...params } });
        }
      }
      return invalidate();
    },
  });

  const remove = trpc.userIndicators.delete.useMutation({
    onSuccess: (_, variables) => {
      useIndicatorStore.getState().removeInstancesByUserIndicatorId(variables.id);
      return invalidate();
    },
  });

  const duplicate = trpc.userIndicators.duplicate.useMutation({ onSuccess: invalidate });

  const reset = trpc.userIndicators.reset.useMutation({
    onSuccess: () => {
      const store = useIndicatorStore.getState();
      for (const inst of [...store.instances]) {
        store.removeInstance(inst.id);
      }
      return invalidate();
    },
  });

  return {
    indicators: list.data ?? [],
    isLoading: list.isLoading,
    isError: list.isError,
    refetch: list.refetch,
    create,
    update,
    remove,
    duplicate,
    reset,
  };
};
