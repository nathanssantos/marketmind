import { usePollingInterval } from '@renderer/hooks/usePollingInterval';
import type { RouterOutputs } from '@renderer/services/trpc';
import { trpc } from '@renderer/utils/trpc';
import { executionTrails } from '@marketmind/utils';
import {
  storedTrailingValue,
  symbolTrailingSettings,
  type TrailingStopSettingChange,
  type TrailingStopSettings,
} from '../Trading/WatcherManager/trailingStopSettings';
import { useSymbolTrailingUpdate } from './useSymbolTrailingUpdate';

const POSITION_OPENED_FROM_TICKET = { setupType: null };
const POLLING_MS = 10_000;
const STALE_MS = 5000;

interface SymbolTrailing {
  settings: TrailingStopSettings;
  changeSetting: TrailingStopSettingChange;
  ownConfig: NonNullable<RouterOutputs['trading']['getSymbolTrailingConfig']> | null;
  updateSoon: ReturnType<typeof useSymbolTrailingUpdate>['updateSoon'];
  isPending: boolean;
}

export const useSymbolTrailing = (walletId: string, symbol: string): SymbolTrailing => {
  const refetchInterval = usePollingInterval(POLLING_MS, { wsBacked: true });
  const { data: symbolConfig } = trpc.trading.getSymbolTrailingConfig.useQuery(
    { walletId, symbol },
    { enabled: !!walletId && !!symbol, refetchInterval, staleTime: STALE_MS },
  );
  const { data: walletConfig } = trpc.autoTrading.getConfig.useQuery(
    { walletId },
    { enabled: !!walletId, refetchInterval, staleTime: STALE_MS },
  );
  const { updateSoon, isPending } = useSymbolTrailingUpdate(walletId, symbol);

  return {
    settings: {
      ...symbolTrailingSettings(symbolConfig, walletConfig),
      trailingStopEnabled: executionTrails({ execution: POSITION_OPENED_FROM_TICKET, symbolConfig, walletConfig }),
    },
    changeSetting: (field, value) => updateSoon({
      [field]: storedTrailingValue(value),
      ...(field === 'trailingStopEnabled' ? { useIndividualConfig: true } : {}),
    }),
    ownConfig: symbolConfig?.useIndividualConfig ? symbolConfig : null,
    updateSoon,
    isPending,
  };
};
