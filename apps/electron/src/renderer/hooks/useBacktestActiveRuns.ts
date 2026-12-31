import { trpc } from '../utils/trpc';

const ACTIVE_RUNS_POLL_MS = 5_000;

export const useBacktestActiveRuns = () => {
  const query = trpc.backtest.getActiveRuns.useQuery(undefined, {
    refetchInterval: ACTIVE_RUNS_POLL_MS,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });

  return {
    activeRuns: query.data ?? [],
    hasActiveRuns: (query.data?.length ?? 0) > 0,
    isLoading: query.isLoading,
  };
};
