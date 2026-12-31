import { useMemo } from 'react';
import { useSaveAutoTradingConfig } from '../../hooks/useSaveAutoTradingConfig';
import { useStrategyList } from '../../hooks/useSetupDetection';
import { trpc } from '../../utils/trpc';

export interface SetupOption {
  id: string;
  name: string;
  testedTimeframes: string[] | undefined;
}

interface SetupToggles {
  setups: SetupOption[];
  isEnabled: (setupId: string) => boolean;
  enabledCount: number;
  areAllEnabled: boolean;
  toggle: (setupId: string) => void;
  toggleAll: () => void;
  isLoading: boolean;
  isSaving: boolean;
}

export const useSetupToggles = (walletId: string): SetupToggles => {
  const { data: config, isLoading: isLoadingConfig } = trpc.autoTrading.getConfig.useQuery({ walletId }, { enabled: !!walletId });
  const { data: strategies, isLoading: isLoadingStrategies } = useStrategyList({ excludeStatuses: ['unprofitable', 'deprecated'] });
  const { mutate, isPending } = useSaveAutoTradingConfig();

  const setups = useMemo(() => (strategies ?? []).filter(({ enabled }) => enabled), [strategies]);
  const enabledSetupTypes = config?.enabledSetupTypes ?? [];
  const isEnabled = (setupId: string): boolean => enabledSetupTypes.includes(setupId);
  const enabledCount = setups.filter(({ id }) => isEnabled(id)).length;

  return {
    setups,
    isEnabled,
    enabledCount,
    areAllEnabled: setups.length > 0 && enabledCount === setups.length,
    toggle: (setupId) => mutate({
      walletId,
      enabledSetupTypes: isEnabled(setupId)
        ? enabledSetupTypes.filter((enabledId) => enabledId !== setupId)
        : [...enabledSetupTypes, setupId],
    }),
    toggleAll: () => mutate({
      walletId,
      enabledSetupTypes: enabledCount === setups.length ? [] : setups.map(({ id }) => id),
    }),
    isLoading: isLoadingConfig || isLoadingStrategies,
    isSaving: isPending,
  };
};
