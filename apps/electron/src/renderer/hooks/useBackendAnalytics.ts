import { QUERY_CONFIG } from '@shared/constants';
import type { RouterOutputs } from '../services/trpc';
import { trpc } from '../utils/trpc';
import { usePollingInterval } from './usePollingInterval';

export type AnalyticsPeriod = 'day' | 'week' | 'month' | 'all';

const BINANCE_TZ = 'UTC';

type AnalyticsOutputs = RouterOutputs['analytics'];

export interface BackendAnalytics {
  performance: AnalyticsOutputs['getPerformance'] | undefined;
  setupStats: AnalyticsOutputs['getSetupStats'];
  equityCurve: AnalyticsOutputs['getEquityCurve'];
  isLoadingPerformance: boolean;
  isLoadingEquityCurve: boolean;
}

export const useBackendAnalytics = (walletId: string, period: AnalyticsPeriod = 'all'): BackendAnalytics => {
  const performancePolling = usePollingInterval(QUERY_CONFIG.REFETCH_INTERVAL.SLOW, { wsBacked: true });
  const statsPolling = usePollingInterval(QUERY_CONFIG.REFETCH_INTERVAL.NORMAL, { wsBacked: true });

  const { data: performance, isLoading: isLoadingPerformance } =
    trpc.analytics.getPerformance.useQuery(
      { walletId, period, tz: BINANCE_TZ },
      { enabled: !!walletId, refetchInterval: performancePolling, staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM, refetchOnMount: true }
    );

  const { data: setupStats } =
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
    isLoadingEquityCurve,
  };
};
