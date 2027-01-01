import { useMemo } from 'react';
import { trpc } from '../utils/trpc';
import { usePollingInterval } from './usePollingInterval';
import { useSocketEvent } from './socket';

const ACTIVE_SYMBOLS_POLLING_MS = 30_000;
const ACTIVE_SYMBOLS_STALE_TIME_MS = 10_000;

export const useActiveChartSymbols = (): Set<string> => {
  const utils = trpc.useUtils();
  const pollingInterval = usePollingInterval(ACTIVE_SYMBOLS_POLLING_MS);

  const { data } = trpc.kline.getActiveSymbols.useQuery(undefined, {
    staleTime: ACTIVE_SYMBOLS_STALE_TIME_MS,
    refetchInterval: pollingInterval,
  });

  useSocketEvent('symbols:active:updated', () => {
    void utils.kline.getActiveSymbols.invalidate();
  });

  return useMemo(() => new Set(data ?? []), [data]);
};
