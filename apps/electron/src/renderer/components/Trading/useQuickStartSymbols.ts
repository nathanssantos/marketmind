import { AUTO_TRADING_CONFIG, type MarketType, type TimeInterval } from '@marketmind/types';
import { useFilteredSymbolsForQuickStart } from '@renderer/hooks/useBackendAutoTrading';
import { useDebounce } from '@renderer/hooks/useDebounce';
import type { RouterOutputs } from '@renderer/services/trpc';
import { trpc } from '@renderer/utils/trpc';
import type { BtcTrendStatus } from './DirectionBadge';
import { COUNT_DEBOUNCE_MS, MARKET_CONDITIONS_STALE_MS } from './WatcherManager/constants';

export type AutoTradingConfig = RouterOutputs['autoTrading']['getConfig'];

interface QuickStartSymbolsInput {
  walletId: string;
  marketType: MarketType;
  timeframe: TimeInterval;
  count: number;
  config: AutoTradingConfig | undefined;
  followsBtcTrend: boolean;
}

export interface QuickStartSymbols {
  symbols: string[];
  effectiveMax: number;
  isLoading: boolean;
  skippedTrendCount: number;
  btcTrendStatus: BtcTrendStatus | undefined;
}

export const useQuickStartSymbols = ({
  walletId,
  marketType,
  timeframe,
  count,
  config,
  followsBtcTrend,
}: QuickStartSymbolsInput): QuickStartSymbols => {
  const { filteredSymbols, maxAffordableWatchers, isLoadingFiltered, skippedTrend } = useFilteredSymbolsForQuickStart({
    walletId,
    marketType,
    interval: timeframe,
    limit: useDebounce(count, COUNT_DEBOUNCE_MS),
    useBtcCorrelationFilter: followsBtcTrend,
  });

  const { data: btcTrendStatus } = trpc.autoTrading.getBtcTrendStatus.useQuery(
    { interval: timeframe },
    { enabled: config?.useBtcCorrelationFilter === true, staleTime: MARKET_CONDITIONS_STALE_MS },
  );

  const skipsExtremeFunding = marketType === 'FUTURES' && config?.useFundingFilter === true;
  const { data: fundingRates } = trpc.autoTrading.getBatchFundingRates.useQuery(
    { symbols: filteredSymbols },
    { enabled: skipsExtremeFunding && filteredSymbols.length > 0, staleTime: MARKET_CONDITIONS_STALE_MS },
  );

  const extremeRates = skipsExtremeFunding ? (fundingRates ?? []).filter(({ isExtreme }) => isExtreme) : [];
  const extremeSymbols = new Set(extremeRates.map(({ symbol }) => symbol));

  return {
    symbols: filteredSymbols.filter((symbol) => !extremeSymbols.has(symbol)),
    effectiveMax: Math.min(maxAffordableWatchers ?? AUTO_TRADING_CONFIG.TARGET_COUNT.MAX, AUTO_TRADING_CONFIG.TARGET_COUNT.MAX),
    isLoading: isLoadingFiltered,
    skippedTrendCount: skippedTrend.length,
    btcTrendStatus,
  };
};
