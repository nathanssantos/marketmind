import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { QueryHandle } from '../services/trpc';
import { trpc } from '../utils/trpc';

export const useStrategyCatalog = (): QueryHandle<'strategySignals', 'catalog'> =>
  trpc.strategySignals.catalog.useQuery(undefined, { staleTime: Infinity });

export const useStrategyName = (): ((strategyId: string) => string) => {
  const { t } = useTranslation();
  const { data: catalog } = useStrategyCatalog();

  return useCallback(
    (strategyId) =>
      catalog?.find(({ id }) => id === strategyId)?.name ??
      t(`chart.strategies.names.${strategyId}`, { defaultValue: strategyId }),
    [catalog, t],
  );
};
