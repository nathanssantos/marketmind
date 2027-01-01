import { IS_E2E_BYPASS_AUTH, QUERY_CONFIG, SYNTHETIC_E2E_USER } from '@shared/constants';
import { useCallback } from 'react';
import type { RouterOutputs } from '../../services/trpc';
import { trpc } from '../../utils/trpc';

const REFUSED_ACCESS = ['UNAUTHORIZED', 'FORBIDDEN'];
const MAX_RETRIES = 3;
const FIRST_RETRY_DELAY_MS = 1000;
const LONGEST_RETRY_DELAY_MS = 5000;

export type ReloadUserAfter = <Result>(request: Promise<Result>) => Promise<Result>;

export interface CurrentUser {
  currentUser: RouterOutputs['auth']['me'] | typeof SYNTHETIC_E2E_USER | undefined;
  isLoading: boolean;
  reloadUserAfter: ReloadUserAfter;
}

export const useCurrentUser = (): CurrentUser => {
  const { data, isLoading, refetch } = trpc.auth.me.useQuery(undefined, {
    retry: (failureCount, { message }) =>
      !REFUSED_ACCESS.some((refusal) => message.includes(refusal)) && failureCount < MAX_RETRIES,
    retryDelay: (attemptIndex) => Math.min(FIRST_RETRY_DELAY_MS * 2 ** attemptIndex, LONGEST_RETRY_DELAY_MS),
    staleTime: QUERY_CONFIG.STALE_TIME.LONG,
    enabled: !IS_E2E_BYPASS_AUTH,
  });

  const reloadUserAfter = useCallback<ReloadUserAfter>(async (request) => {
    const result = await request;
    await refetch();
    return result;
  }, [refetch]);

  return {
    currentUser: IS_E2E_BYPASS_AUTH ? SYNTHETIC_E2E_USER : data,
    isLoading: IS_E2E_BYPASS_AUTH ? false : isLoading,
    reloadUserAfter,
  };
};
