import { QUERY_CONFIG } from '@shared/constants';
import { trpc } from '../utils/trpc';
import { usePollingInterval } from './usePollingInterval';

export type AnalyticsPeriod = 'day' | 'week' | 'month' | 'all';

const BINANCE_TZ = 'UTC';

export const useBackendAnalytics = (walletId: string, period: AnalyticsPeriod = 'all') => {
  const performancePolling = usePollingInterval(QUERY_CONFIG.REFETCH_INTERVAL.SLOW, { wsBacked: true });
  const statsPolling = usePollingInterval(QUERY_CONFIG.REFETCH_INTERVAL.NORMAL, { wsBacked: true });

  const { data: performance, isLoading: isLoadingPerformance } =
    trpc.analytics.getPerformance.useQuery(
      { walletId, period, tz: BINANCE_TZ },
      { enabled: !!walletId, refetchInterval: performancePolling, staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM, refetchOnMount: true }
    );

  const { data: setupStats, isLoading: isLoadingSetupStats } =
    trpc.analytics.getSetupStats.useQuery(
      { walletId, period, tz: BINANCE_TZ },
      { enabled: !!walletId, refetchInterval: statsPolling }
    );

  const { data: equityCurve, isLoading: isLoadingEquityCurve } =
    trpc.analytics.getEquityCurve.useQuery(
      { walletId, interval: '1d', tz: BINANCE_TZ },
      { enabled: !!walletId, refetchInterval: performancePolling }
    );

  return {
    performance,
    setupStats: setupStats ?? [],
    equityCurve: equityCurve ?? [],
    isLoadingPerformance,
    isLoadingSetupStats,
    isLoadingEquityCurve,
    isLoading:
      isLoadingPerformance ||
      isLoadingSetupStats ||
      isLoadingEquityCurve,
  };
};
