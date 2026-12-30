import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { trpc } from '../utils/trpc';

export const useStrategyCatalog = () => trpc.strategySignals.catalog.useQuery(undefined, { staleTime: Infinity });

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
