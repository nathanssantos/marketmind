import { AUTO_TRADING_CONFIG, type MarketType } from '@marketmind/types';
import { QUERY_CONFIG } from '@shared/constants';
import { keepPreviousData } from '@tanstack/react-query';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { RouterOutputs } from '../services/trpc';
import { trpc } from '../utils/trpc';
import { usePollingInterval } from './usePollingInterval';

const RANKING_STALE_TIME_MS = 300_000;
const QUICK_START_STALE_TIME_MS = 30_000;
const CAPITAL_LIMITS_STALE_TIME_MS = 5000;
const RANKED_SYMBOLS = 50;
const ROTATIONS_LISTED = 10;

type AutoTradingOutputs = RouterOutputs['autoTrading'];

export interface BackendAutoTrading {
  config: AutoTradingOutputs['getConfig'] | undefined;
  startWatcher: (
    symbol: string,
    interval: string,
    profileId?: string,
    marketType?: MarketType,
  ) => Promise<AutoTradingOutputs['startWatcher']>;
  stopWatcher: (symbol: string, interval: string, marketType?: MarketType) => Promise<AutoTradingOutputs['stopWatcher']>;
  stopAllWatchers: () => Promise<AutoTradingOutputs['stopAllWatchers']>;
  startWatchersBulk: (
    symbols: string[],
    interval: string,
    profileId?: string,
    marketType?: MarketType,
    targetCount?: number,
  ) => Promise<AutoTradingOutputs['startWatchersBulk']>;
  emergencyStop: () => Promise<AutoTradingOutputs['emergencyStop']>;
  watcherStatus: AutoTradingOutputs['getWatcherStatus'] | undefined;
  isLoadingWatcherStatus: boolean;
  isStartingWatcher: boolean;
  isStoppingWatcher: boolean;
  isStoppingAllWatchers: boolean;
  isStartingWatchersBulk: boolean;
  isEmergencyStopping: boolean;
}

export const useBackendAutoTrading = (walletId: string): BackendAutoTrading => {
  const utils = trpc.useUtils();

  const { data: config } = trpc.autoTrading.getConfig.useQuery({ walletId }, { enabled: !!walletId });
  const { data: watcherStatus, isLoading: isLoadingWatcherStatus } = trpc.autoTrading.getWatcherStatus.useQuery(
    { walletId },
    { enabled: !!walletId, refetchInterval: QUERY_CONFIG.REFETCH_INTERVAL.REALTIME },
  );

  const refreshWatchersOnSuccess = {
    onSuccess: (): void => {
      void utils.autoTrading.getWatcherStatus.invalidate();
    },
  };
  const { mutateAsync: sendStart, isPending: isStartingWatcher } =
    trpc.autoTrading.startWatcher.useMutation(refreshWatchersOnSuccess);
  const { mutateAsync: sendStop, isPending: isStoppingWatcher } =
    trpc.autoTrading.stopWatcher.useMutation(refreshWatchersOnSuccess);
  const { mutateAsync: sendStopAll, isPending: isStoppingAllWatchers } =
    trpc.autoTrading.stopAllWatchers.useMutation(refreshWatchersOnSuccess);
  const { mutateAsync: sendStartBulk, isPending: isStartingWatchersBulk } =
    trpc.autoTrading.startWatchersBulk.useMutation(refreshWatchersOnSuccess);
  const { mutateAsync: sendEmergencyStop, isPending: isEmergencyStopping } =
    trpc.autoTrading.emergencyStop.useMutation({
      onSuccess: () => {
        void utils.autoTrading.getWatcherStatus.invalidate();
        void utils.autoTrading.getActiveExecutions.invalidate();
        void utils.autoTrading.getConfig.invalidate();
      },
    });

  return {
    config,
    startWatcher: useCallback(
      (symbol, interval, profileId, marketType) => sendStart({ walletId, symbol, interval, profileId, marketType }),
      [walletId, sendStart],
    ),
    stopWatcher: useCallback(
      (symbol, interval, marketType) => sendStop({ walletId, symbol, interval, marketType }),
      [walletId, sendStop],
    ),
    stopAllWatchers: useCallback(() => sendStopAll({ walletId }), [walletId, sendStopAll]),
    startWatchersBulk: useCallback(
      (symbols, interval, profileId, marketType, targetCount) =>
        sendStartBulk({ walletId, symbols, interval, profileId, marketType, targetCount }),
      [walletId, sendStartBulk],
    ),
    emergencyStop: useCallback(() => sendEmergencyStop({ walletId }), [walletId, sendEmergencyStop]),
    watcherStatus,
    isLoadingWatcherStatus,
    isStartingWatcher,
    isStoppingWatcher,
    isStoppingAllWatchers,
    isStartingWatchersBulk,
    isEmergencyStopping,
  };
};

export const useDynamicSymbolScores = (
  marketType: MarketType = 'FUTURES',
  limit = RANKED_SYMBOLS,
): { symbolScores: AutoTradingOutputs['getDynamicSymbolScores']; isLoadingScores: boolean } => {
  const { data, isLoading } = trpc.autoTrading.getDynamicSymbolScores.useQuery(
    { marketType, limit },
    { staleTime: RANKING_STALE_TIME_MS },
  );
  return { symbolScores: data ?? [], isLoadingScores: isLoading };
};

export interface FilteredSymbolsForQuickStart {
  filteredSymbols: string[];
  maxAffordableWatchers: number | undefined;
  isLoadingFiltered: boolean;
}

interface QuickStartSymbolsQuery {
  walletId: string;
  marketType: MarketType;
  interval: string;
  limit: number;
  useBtcCorrelationFilter?: boolean;
}

export const useFilteredSymbolsForQuickStart = ({ walletId, marketType, interval, limit, useBtcCorrelationFilter = true }: QuickStartSymbolsQuery): FilteredSymbolsForQuickStart => {
  const { data, isLoading } = trpc.autoTrading.getFilteredSymbolsForQuickStart.useQuery(
    { walletId, marketType, interval, limit: Math.max(1, limit), useBtcCorrelationFilter },
    { enabled: !!walletId && limit >= 1, staleTime: QUICK_START_STALE_TIME_MS, placeholderData: keepPreviousData },
  );

  return {
    filteredSymbols: data?.symbols ?? [],
    maxAffordableWatchers: data?.maxAffordableWatchers,
    isLoadingFiltered: isLoading,
  };
};

export const useTopCoinsByMarketCap = (
  marketType: MarketType = 'FUTURES',
  limit: number = AUTO_TRADING_CONFIG.TARGET_COUNT.MAX,
): { topCoins: AutoTradingOutputs['getTopCoinsByMarketCap']; isLoadingTopCoins: boolean } => {
  const { data, isLoading } = trpc.autoTrading.getTopCoinsByMarketCap.useQuery(
    { marketType, limit },
    { staleTime: RANKING_STALE_TIME_MS },
  );
  return { topCoins: data ?? [], isLoadingTopCoins: isLoading };
};

export const useRotationStatus = (
  walletId: string,
): { rotationStatus: AutoTradingOutputs['getRotationStatus'] | undefined; isLoadingRotationStatus: boolean } => {
  const rotationPolling = usePollingInterval(QUERY_CONFIG.REFETCH_INTERVAL.REALTIME);
  const { data, isLoading } = trpc.autoTrading.getRotationStatus.useQuery(
    { walletId },
    { enabled: !!walletId, refetchInterval: rotationPolling },
  );
  return { rotationStatus: data, isLoadingRotationStatus: isLoading };
};

export const useRotationHistory = (
  walletId: string,
  limit = ROTATIONS_LISTED,
): { rotationHistory: AutoTradingOutputs['getRotationHistory']['history']; isLoadingRotationHistory: boolean } => {
  const { data, isLoading } = trpc.autoTrading.getRotationHistory.useQuery(
    { walletId, limit },
    { enabled: !!walletId },
  );
  return { rotationHistory: data?.history ?? [], isLoadingRotationHistory: isLoading };
};

export const useTriggerRotation = (
  walletId: string,
): { triggerRotation: () => Promise<AutoTradingOutputs['triggerSymbolRotation']>; isTriggeringRotation: boolean } => {
  const utils = trpc.useUtils();

  const mutation = trpc.autoTrading.triggerSymbolRotation.useMutation({
    onSuccess: () => {
      void utils.autoTrading.getWatcherStatus.invalidate();
      void utils.autoTrading.getRotationStatus.invalidate();
      void utils.autoTrading.getRotationHistory.invalidate();
    },
  });

  return {
    triggerRotation: () => mutation.mutateAsync({ walletId }),
    isTriggeringRotation: mutation.isPending,
  };
};

export const useCapitalLimits = (
  walletId: string,
  marketType: MarketType,
): { formatCapitalTooltip: () => string } => {
  const { t } = useTranslation();
  const { data } = trpc.autoTrading.getCapitalLimits.useQuery(
    { walletId, marketType },
    { enabled: !!walletId, staleTime: CAPITAL_LIMITS_STALE_TIME_MS }
  );

  const formatCapitalTooltip = (): string => {
    if (!data) return '';
    return t('tradingProfiles.dynamicSelection.capitalTooltip', {
      balance: `$${data.walletBalance.toFixed(2)}`,
      percent: data.positionSizePercent,
      value: `$${data.orderValue.toFixed(2)}`,
    });
  };

  return { formatCapitalTooltip };
};
