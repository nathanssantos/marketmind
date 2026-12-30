import { useCallback } from 'react';
import { QUERY_CONFIG } from '@shared/constants';
import { trpc } from '../utils/trpc';
import { useMutationWithToast } from './useMutationWithToast';
import { useSocketEvent, useUserChannelSubscription } from './socket';
import { usePollingInterval } from './usePollingInterval';

export const useSignalSuggestions = (walletId: string, userId?: string) => {
  const utils = trpc.useUtils();
  const pollingInterval = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL);

  const { data: suggestions, isLoading } = trpc.signalSuggestions.list.useQuery(
    { walletId, status: 'pending' },
    {
      enabled: !!walletId,
      refetchInterval: pollingInterval,
      staleTime: QUERY_CONFIG.STALE_TIME.FAST,
    },
  );

  useUserChannelSubscription(userId);
  useSocketEvent(
    'signal-suggestion',
    () => {
      void utils.signalSuggestions.list.invalidate();
    },
    !!userId,
  );

  const acceptMutation = trpc.signalSuggestions.accept.useMutation({
    onSuccess: () => {
      void utils.signalSuggestions.list.invalidate();
      void utils.trading.getTradeExecutions.invalidate();
    },
  });

  const rejectMutation = trpc.signalSuggestions.reject.useMutation({
    onSuccess: () => {
      void utils.signalSuggestions.list.invalidate();
    },
  });

  const { run: runAccept } = useMutationWithToast(acceptMutation, { failureKey: 'trading.suggestions.acceptFailed' });
  const { run: runReject } = useMutationWithToast(rejectMutation, { failureKey: 'trading.suggestions.rejectFailed' });

  const accept = useCallback(
    (id: string, positionSizePercent?: number) => runAccept({ id, positionSizePercent }),
    [runAccept],
  );

  const reject = useCallback(
    (id: string) => runReject({ id }),
    [runReject],
  );

  return {
    suggestions: suggestions ?? [],
    isLoading,
    accept,
    reject,
    isAccepting: acceptMutation.isPending,
    isRejecting: rejectMutation.isPending,
  };
};
