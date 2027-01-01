import { usePollingInterval } from '@renderer/hooks/usePollingInterval';
import type { RouterOutputs } from '@renderer/services/trpc';
import { trpc } from '@renderer/utils/trpc';
import { QUERY_CONFIG } from '@shared/constants';

export type TodayPnl = RouterOutputs['analytics']['getDailyPerformance'][number];

const ISO_DATE_LENGTH = 'YYYY-MM-DD'.length;

export const useTodayPnl = (walletId: string | undefined): TodayPnl | undefined => {
  const refetchInterval = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL, { wsBacked: true });
  const now = new Date();
  const { data: days } = trpc.analytics.getDailyPerformance.useQuery(
    { walletId: walletId ?? '', year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, tz: 'UTC' },
    { enabled: !!walletId, staleTime: QUERY_CONFIG.STALE_TIME.FAST, refetchInterval },
  );
  const today = now.toISOString().slice(0, ISO_DATE_LENGTH);
  return days?.find(({ date }) => date === today);
};
