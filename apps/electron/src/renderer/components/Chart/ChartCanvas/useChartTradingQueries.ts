import type { MarketType } from '@marketmind/types';
import { TIME_MS } from '@marketmind/types';
import { useOrphanOrders } from '@renderer/hooks/useOrphanOrders';
import { usePollingInterval } from '@renderer/hooks/usePollingInterval';
import type { RouterOutputs } from '@renderer/services/trpc';
import { trpc } from '@renderer/utils/trpc';
import { QUERY_CONFIG } from '@shared/constants/queryConfig';
import type { ActiveExecutionRow } from './tradeRows';

const SYMBOL_FILTERS_STALE_TIME_MS = TIME_MS.HOUR;

interface ChartTradingQueriesTarget {
  walletId: string | undefined;
  symbol: string | undefined;
  marketType: MarketType;
}

interface ChartTradingQueries extends ReturnType<typeof useOrphanOrders> {
  backendExecutions: ActiveExecutionRow[] | undefined;
  symbolTrailingConfig: RouterOutputs['trading']['getSymbolTrailingConfig'] | undefined;
  walletAutoTradingConfig: RouterOutputs['autoTrading']['getConfig'] | undefined;
  tradingProfiles: RouterOutputs['tradingProfiles']['list'] | undefined;
  symbolFiltersData: RouterOutputs['trading']['getSymbolFilters'] | undefined;
}

export const useChartTradingQueries = ({ walletId: activeWalletId, symbol, marketType }: ChartTradingQueriesTarget): ChartTradingQueries => {
  const walletId = activeWalletId ?? '';
  const hasWallet = Boolean(activeWalletId);
  const hasWalletAndSymbol = hasWallet && Boolean(symbol);
  const executionPolling = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL, { wsBacked: true });
  const configPolling = usePollingInterval(QUERY_CONFIG.REFETCH_INTERVAL.NORMAL, { wsBacked: true });
  const configFreshness = { refetchInterval: configPolling, staleTime: QUERY_CONFIG.STALE_TIME.MEDIUM };

  const { data: backendExecutions } = trpc.autoTrading.getActiveExecutions.useQuery(
    { walletId },
    { enabled: hasWalletAndSymbol, refetchInterval: executionPolling, staleTime: QUERY_CONFIG.STALE_TIME.FAST }
  );

  const ordersOnTheExchange = useOrphanOrders(walletId, backendExecutions ?? [], symbol);

  const { data: symbolTrailingConfig } = trpc.trading.getSymbolTrailingConfig.useQuery(
    { walletId, symbol: symbol ?? '' },
    { enabled: hasWalletAndSymbol, ...configFreshness }
  );

  const { data: walletAutoTradingConfig } = trpc.autoTrading.getConfig.useQuery({ walletId }, { enabled: hasWallet, ...configFreshness });

  const { data: tradingProfiles } = trpc.tradingProfiles.list.useQuery(undefined, {
    enabled: backendExecutions?.some(({ profileId }) => profileId) ?? false,
    ...configFreshness,
  });

  const { data: symbolFiltersData } = trpc.trading.getSymbolFilters.useQuery(
    { symbol: symbol ?? '', marketType },
    { enabled: Boolean(symbol), staleTime: SYMBOL_FILTERS_STALE_TIME_MS }
  );

  return { ...ordersOnTheExchange, backendExecutions, symbolTrailingConfig, walletAutoTradingConfig, tradingProfiles, symbolFiltersData };
};
