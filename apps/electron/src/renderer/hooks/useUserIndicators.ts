import type { IndicatorParamValue } from '@marketmind/trading-core';
import { useIndicatorStore } from '../store/indicatorStore';
import type { MutationHandle, RouterOutputs } from '../services/trpc';
import { trpc } from '../utils/trpc';

const INDICATORS_STALE_TIME_MS = 300_000;

export interface UserIndicators {
  indicators: RouterOutputs['userIndicators']['list'];
  isLoading: boolean;
  create: MutationHandle<'userIndicators', 'create'>;
  update: MutationHandle<'userIndicators', 'update'>;
  remove: MutationHandle<'userIndicators', 'delete'>;
  duplicate: MutationHandle<'userIndicators', 'duplicate'>;
  reset: MutationHandle<'userIndicators', 'reset'>;
}

export const useUserIndicators = (): UserIndicators => {
  const utils = trpc.useUtils();
  const invalidate = (): Promise<void> => utils.userIndicators.list.invalidate();

  const list = trpc.userIndicators.list.useQuery(undefined, {
    staleTime: INDICATORS_STALE_TIME_MS,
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
    create,
    update,
    remove,
    duplicate,
    reset,
  };
};
