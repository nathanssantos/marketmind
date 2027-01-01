import type { RouterOutputs } from '@renderer/services/trpc';
import { trpc } from '@renderer/utils/trpc';
import type { ChangeEvent } from 'react';
import { MAX_LEVERAGE } from '../constants';
import { useConfigAutosave } from './useConfigAutosave';

export interface WatcherConfigEditor {
  config: RouterOutputs['autoTrading']['getConfig'] | undefined;
  isSaving: boolean;
  handleConfigUpdate: (updates: Record<string, unknown>) => void;
  handleFilterToggle: (filterKey: string, value: boolean) => void;
  handleLeverageChange: (e: ChangeEvent<HTMLInputElement>) => void;
  handleConfluenceMinScoreChange: (value: number) => void;
}

export const useWatcherConfig = (walletId: string): WatcherConfigEditor => {
  const { data: config } = trpc.autoTrading.getConfig.useQuery(
    { walletId },
    { enabled: !!walletId, staleTime: 30_000 }
  );
  const { saveSoon, isSaving } = useConfigAutosave(walletId);

  const handleLeverageChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const leverage = parseInt(e.target.value, 10);
    if (isNaN(leverage) || leverage < 1 || leverage > MAX_LEVERAGE) return;
    saveSoon({ leverage });
  };

  return {
    config,
    isSaving,
    handleConfigUpdate: saveSoon,
    handleFilterToggle: (filterKey, value) => saveSoon({ [filterKey]: value }),
    handleLeverageChange,
    handleConfluenceMinScoreChange: (confluenceMinScore) => saveSoon({ confluenceMinScore }),
  };
};
