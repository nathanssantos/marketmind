import { QUERY_CONFIG } from '@shared/constants';
import { useQuery } from '@tanstack/react-query';
import { trpc, type QueryHandle, type RouterInputs } from '../services/trpc';

type UseStrategyListOptions = NonNullable<RouterInputs['setupDetection']['listStrategies']>;

export const useStrategyList = (options: UseStrategyListOptions = {}): QueryHandle<'setupDetection', 'listStrategies'> =>
  useQuery({
    queryKey: ['strategies', options],
    queryFn: () => trpc.setupDetection.listStrategies.query(options),
    staleTime: QUERY_CONFIG.STALE_TIME.LONG,
  });
