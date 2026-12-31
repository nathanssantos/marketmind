import { useQuery } from '@tanstack/react-query';
import { QUERY_CONFIG } from '@shared/constants';
import { trpc } from '../services/trpc';

interface UseStrategyListOptions {
  includeStatuses?: ('active' | 'experimental' | 'deprecated' | 'unprofitable')[];
  excludeStatuses?: ('active' | 'experimental' | 'deprecated' | 'unprofitable')[];
  includeUnprofitable?: boolean;
}

export const useStrategyList = (options: UseStrategyListOptions = {}) => {
  return useQuery({
    queryKey: ['strategies', options],
    queryFn: async () => {
      const strategies = await trpc.setupDetection.listStrategies.query(options);
      return strategies;
    },
    staleTime: QUERY_CONFIG.STALE_TIME.LONG,
  });
};



