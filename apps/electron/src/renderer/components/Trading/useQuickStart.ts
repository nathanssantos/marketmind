import type { MarketType, TimeInterval } from '@marketmind/types';
import type { DirectionMode } from '@renderer/components/ui';
import { DEFAULT_TIMEFRAME } from '@renderer/constants/defaults';
import { useCapitalLimits, type BackendAutoTrading } from '@renderer/hooks/useBackendAutoTrading';
import { useState } from 'react';
import { useQuickStartSymbols, type AutoTradingConfig, type QuickStartSymbols } from './useQuickStartSymbols';
import { QUICK_START_COUNT } from './WatcherManager/constants';

interface QuickStartOptions {
  walletId: string;
  config: AutoTradingConfig | undefined;
  startWatchersBulk: BackendAutoTrading['startWatchersBulk'];
}

export interface QuickStart extends Omit<QuickStartSymbols, 'symbols'> {
  marketType: MarketType;
  setMarketType: (marketType: MarketType) => void;
  timeframe: TimeInterval;
  setTimeframe: (timeframe: TimeInterval) => void;
  count: number;
  setCount: (count: number) => void;
  countToStart: number;
  directionMode: DirectionMode;
  followsBtcTrend: boolean;
  capitalTooltip: string;
  canStart: boolean;
  start: () => Promise<void>;
}

export const useQuickStart = ({ walletId, config, startWatchersBulk }: QuickStartOptions): QuickStart => {
  const [marketType, setMarketType] = useState<MarketType>('FUTURES');
  const [timeframe, setTimeframe] = useState<TimeInterval>(DEFAULT_TIMEFRAME);
  const [count, setCount] = useState(QUICK_START_COUNT);

  const { formatCapitalTooltip } = useCapitalLimits(walletId, marketType);
  const followsBtcTrend = config?.useBtcCorrelationFilter ?? false;
  const { symbols, ...selection } = useQuickStartSymbols({ walletId, marketType, timeframe, count, config, followsBtcTrend });

  return {
    ...selection,
    marketType,
    setMarketType,
    timeframe,
    setTimeframe,
    count,
    setCount,
    countToStart: Math.min(count, selection.effectiveMax),
    directionMode: config?.directionMode ?? 'auto',
    followsBtcTrend,
    capitalTooltip: formatCapitalTooltip(),
    canStart: !selection.isLoading && symbols.length > 0 && selection.effectiveMax > 0,
    start: async () => {
      await startWatchersBulk(symbols, timeframe, undefined, marketType, count);
    },
  };
};
