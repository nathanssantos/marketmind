import { QUERY_CONFIG } from '@shared/constants';
import { useCallback } from 'react';
import { trpc } from '../utils/trpc';

const CATEGORY = 'ui';
const NO_PREFERENCES: Record<string, unknown> = {};

export interface UIPreferences {
  preferences: Record<string, unknown>;
  set: (key: string, value: unknown) => Promise<void>;
}

export const useUIPreferences = (): UIPreferences => {
  const utils = trpc.useUtils();

  const { data: preferences } = trpc.preferences.getByCategory.useQuery(
    { category: CATEGORY },
    { staleTime: QUERY_CONFIG.STALE_TIME.LONG },
  );

  const { mutateAsync: sendPreference } = trpc.preferences.set.useMutation({
    onSuccess: () => {
      void utils.preferences.getByCategory.invalidate({ category: CATEGORY });
      void utils.preferences.getAll.invalidate();
    },
  });

  const set = useCallback(async (key: string, value: unknown): Promise<void> => {
    await sendPreference({ category: CATEGORY, key, value });
  }, [sendPreference]);

  return { preferences: preferences ?? NO_PREFERENCES, set };
};
