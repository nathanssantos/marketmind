import type { RouterOutputs } from '../services/trpc';
import { trpc } from '../utils/trpc';

const ACTIVE_RUNS_POLL_MS = 5_000;
const NO_RUNS: RouterOutputs['backtest']['getActiveRuns'] = [];

export const useBacktestActiveRuns = (): { activeRuns: RouterOutputs['backtest']['getActiveRuns']; hasActiveRuns: boolean } => {
  const { data } = trpc.backtest.getActiveRuns.useQuery(undefined, {
    refetchInterval: ACTIVE_RUNS_POLL_MS,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    staleTime: 0,
  });

  const activeRuns = data ?? NO_RUNS;

  return {
    activeRuns,
    hasActiveRuns: activeRuns.length > 0,
  };
};
