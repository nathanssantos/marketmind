import { QUERY_CONFIG } from '@shared/constants';
import { trpc } from '../utils/trpc';

interface SignedInUiPreferences {
  isAuthenticated: boolean;
  preferences: Record<string, unknown> | undefined;
}

export const useSignedInUiPreferences = (): SignedInUiPreferences => {
  const { data: currentUser } = trpc.auth.me.useQuery(undefined, {
    retry: false,
    staleTime: QUERY_CONFIG.STALE_TIME.LONG,
  });
  const isAuthenticated = !!currentUser;

  const { data: preferences } = trpc.preferences.getByCategory.useQuery(
    { category: 'ui' },
    { enabled: isAuthenticated, staleTime: QUERY_CONFIG.STALE_TIME.LONG, retry: false },
  );

  return { isAuthenticated, preferences };
};
