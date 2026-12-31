import { trpc } from '@renderer/utils/trpc';
import { useSaveAutoTradingConfig } from '@renderer/hooks/useSaveAutoTradingConfig';
import { useToast } from '@renderer/hooks/useToast';
import { useCallback, useEffect, useRef, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { MAX_LEVERAGE, SAVE_DEBOUNCE_MS } from '../constants';
import type { RouterOutputs } from '@renderer/services/trpc';
import type { DirectionMode } from '@renderer/components/ui';

interface ChosenValue {
  value: string;
}

export interface WatcherConfigEditor {
  config: RouterOutputs['autoTrading']['getConfig'] | undefined;
  isSaving: boolean;
  handleConfigUpdate: (updates: Record<string, unknown>) => void;
  handleTpModeChange: (details: ChosenValue) => void;
  handleFibonacciLevelLongChange: (details: ChosenValue) => void;
  handleFibonacciLevelShortChange: (details: ChosenValue) => void;
  handleFibonacciSwingRangeChange: (details: ChosenValue) => void;
  handleInitialStopModeChange: (details: ChosenValue) => void;
  handleFilterToggle: (filterKey: string, value: boolean) => void;
  handleDirectionModeChange: (mode: DirectionMode) => void;
  handleAutoRotationToggle: (value: boolean) => void;
  handleLeverageChange: (e: ChangeEvent<HTMLInputElement>) => void;
  handleMaxDrawdownEnabledChange: (enabled: boolean) => void;
  handleMaxDrawdownChange: (value: number) => void;
  handleMaxRiskPerStopEnabledChange: (enabled: boolean) => void;
  handleMaxRiskPerStopChange: (value: number) => void;
  handleConfluenceMinScoreChange: (value: number) => void;
  handleTradingModeChange: (mode: 'auto' | 'semi_assisted') => void;
}

export const useWatcherConfig = (walletId: string): WatcherConfigEditor => {
  const { t } = useTranslation();
  const { success, info } = useToast();
  const utils = trpc.useUtils();

  const { data: config } = trpc.autoTrading.getConfig.useQuery(
    { walletId },
    { enabled: !!walletId, staleTime: 30_000 }
  );

  const lastSentBatchRef = useRef<Record<string, unknown>>({});

  const reloadConfigWhenIdle = (): void => {
    if (Object.keys(pendingUpdates.current).length > 0) return;
    void utils.autoTrading.getConfig.invalidate({ walletId });
  };

  const updateConfig = useSaveAutoTradingConfig({
    reload: reloadConfigWhenIdle,
    onSaved: () => {
      const sent = lastSentBatchRef.current;
      if ('trailingStopEnabled' in sent) {
        const enabled = sent['trailingStopEnabled'];
        const key = enabled ? 'trailingStopEnabled' : 'trailingStopDisabled';
        (enabled ? success : info)(t(`positionTrailingStop.${key}`, { symbol: t('watcherManager.trailingStop.global') }));
      }
      lastSentBatchRef.current = {};
    },
  });

  const mutateRef = useRef(updateConfig.mutate);
  useEffect(() => {
    mutateRef.current = updateConfig.mutate;
  });
  const debounceRef = useRef<ReturnType<typeof setTimeout>>(null);
  const pendingUpdates = useRef<Record<string, unknown>>({});

  const handleConfigUpdate = useCallback((updates: Record<string, unknown>): void => {
    if (!walletId) return;
    void utils.autoTrading.getConfig.cancel({ walletId });
    utils.autoTrading.getConfig.setData({ walletId }, (old) =>
      old ? { ...old, ...updates } : old
    );
    pendingUpdates.current = { ...pendingUpdates.current, ...updates };
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      const batch = pendingUpdates.current;
      pendingUpdates.current = {};
      lastSentBatchRef.current = { ...batch };
      mutateRef.current({ walletId, ...batch });
    }, SAVE_DEBOUNCE_MS);
  }, [walletId, utils]);

  const handleTpModeChange = (details: ChosenValue): void => {
    handleConfigUpdate({ tpCalculationMode: details.value });
  };

  const handleFibonacciLevelLongChange = (details: ChosenValue): void => {
    handleConfigUpdate({ fibonacciTargetLevelLong: details.value });
  };

  const handleFibonacciLevelShortChange = (details: ChosenValue): void => {
    handleConfigUpdate({ fibonacciTargetLevelShort: details.value });
  };

  const handleFibonacciSwingRangeChange = (details: ChosenValue): void => {
    handleConfigUpdate({ fibonacciSwingRange: details.value });
  };

  const handleInitialStopModeChange = (details: ChosenValue): void => {
    handleConfigUpdate({ initialStopMode: details.value });
  };

  const handleFilterToggle = (filterKey: string, value: boolean): void => {
    handleConfigUpdate({ [filterKey]: value });
  };

  const handleDirectionModeChange = (mode: DirectionMode): void => {
    handleConfigUpdate({ directionMode: mode });
  };

  const handleAutoRotationToggle = (value: boolean): void => {
    handleConfigUpdate({ enableAutoRotation: value });
  };

  const handleLeverageChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const leverage = parseInt(e.target.value, 10);
    if (isNaN(leverage) || leverage < 1 || leverage > MAX_LEVERAGE) return;
    handleConfigUpdate({ leverage });
  };

  const handleMaxDrawdownEnabledChange = (enabled: boolean): void => {
    handleConfigUpdate({ maxDrawdownEnabled: enabled });
  };

  const handleMaxDrawdownChange = (value: number): void => {
    handleConfigUpdate({ maxDrawdownPercent: value.toString() });
  };

  const handleMaxRiskPerStopEnabledChange = (enabled: boolean): void => {
    handleConfigUpdate({ maxRiskPerStopEnabled: enabled });
  };

  const handleMaxRiskPerStopChange = (value: number): void => {
    handleConfigUpdate({ maxRiskPerStopPercent: value.toString() });
  };

  const handleConfluenceMinScoreChange = (value: number): void => {
    handleConfigUpdate({ confluenceMinScore: value });
  };

  const handleTradingModeChange = (mode: 'auto' | 'semi_assisted'): void => {
    handleConfigUpdate({ tradingMode: mode });
  };

  return {
    config,
    isSaving: updateConfig.isPending,
    handleConfigUpdate,
    handleTpModeChange,
    handleFibonacciLevelLongChange,
    handleFibonacciLevelShortChange,
    handleFibonacciSwingRangeChange,
    handleInitialStopModeChange,
    handleFilterToggle,
    handleDirectionModeChange,
    handleAutoRotationToggle,
    handleLeverageChange,
    handleMaxDrawdownEnabledChange,
    handleMaxDrawdownChange,
    handleMaxRiskPerStopEnabledChange,
    handleMaxRiskPerStopChange,
    handleConfluenceMinScoreChange,
    handleTradingModeChange,
  };
};
