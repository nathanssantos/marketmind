import type { PatternDefinition } from '@marketmind/trading-core';
import type { MutationHandle } from '../services/trpc';
import { trpc } from '../utils/trpc';

export interface UserPattern {
  id: string;
  patternId: string;
  label: string;
  definition: PatternDefinition;
  isCustom: boolean;
  createdAt: string | Date;
  updatedAt: string | Date;
}

const PATTERNS_STALE_TIME_MS = 300_000;

export interface UserPatterns {
  patterns: UserPattern[];
  isLoading: boolean;
  create: MutationHandle<'userPatterns', 'create'>;
  update: MutationHandle<'userPatterns', 'update'>;
  duplicate: MutationHandle<'userPatterns', 'duplicate'>;
  remove: MutationHandle<'userPatterns', 'delete'>;
}

export const useUserPatterns = (): UserPatterns => {
  const utils = trpc.useUtils();
  const invalidate = (): Promise<void> => utils.userPatterns.list.invalidate();

  const list = trpc.userPatterns.list.useQuery(undefined, {
    staleTime: PATTERNS_STALE_TIME_MS,
    retry: 1,
  });

  const create = trpc.userPatterns.create.useMutation({ onSuccess: invalidate });
  const update = trpc.userPatterns.update.useMutation({ onSuccess: invalidate });
  const duplicate = trpc.userPatterns.duplicate.useMutation({ onSuccess: invalidate });
  const remove = trpc.userPatterns.delete.useMutation({ onSuccess: invalidate });

  return {
    patterns: list.data ?? [],
    isLoading: list.isLoading,
    create, update, duplicate, remove,
  };
};
