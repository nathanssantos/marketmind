import { OPEN_EXECUTIONS_QUERY_INPUT } from '@renderer/hooks/useSymbolOpenPosition';
import { useOpenPositionPrices } from '@renderer/hooks/useBackendTrading';
import { useActiveWallet } from '@renderer/hooks/useActiveWallet';
import { usePortfolioFilters, type PortfolioStats } from '@renderer/hooks/usePortfolioFilters';
import { trpc } from '@renderer/utils/trpc';
import { walletAmountsOf, type WalletAmounts } from '@renderer/utils/walletAmounts';
import { isBinanceSpotAccount } from '@renderer/utils/walletKind';
import { QUERY_CONFIG } from '@shared/constants';
import { usePollingInterval } from '@renderer/hooks/usePollingInterval';
import { useUIStore, type PortfolioFilterOption, type PortfolioSortOption } from '@renderer/store/uiStore';
import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { PortfolioPosition } from './portfolioTypes';
import { getFeeRateForVipLevel } from '@marketmind/types';
import {
  buildPortfolioPositions,
  computeEffectiveCapital,
  computeStopProtectedPnl,
  computeTotalExposure,
  computeTotalFees,
  computeTotalFunding,
  computeTotalMargin,
  computeTpProjectedProfit,
  hasLeveragedPosition,
  type StopProtectedPnl,
  type TpProjectedProfit,
} from './portfolioPositionMath';
import { useTodayPnl, type TodayPnl } from './useTodayPnl';
import type { ViewMode } from './ViewModeToggle';

const PUBLISHED_VIP_LEVEL = 0;

export interface PortfolioWallet extends WalletAmounts {
  id: string;
  walletType: 'paper' | 'testnet' | 'live';
}

export interface PortfolioTotals {
  stopProtectedPnl: StopProtectedPnl;
  tpProjectedProfit: TpProjectedProfit;
  totalExposure: number;
  totalMargin: number;
  totalFees: number;
  totalFunding: number;
  hasLeverage: boolean;
}

interface PortfolioListOptions {
  filterOption: PortfolioFilterOption;
  setFilterOption: (filter: PortfolioFilterOption) => void;
  sortBy: PortfolioSortOption;
  setSortBy: (sort: PortfolioSortOption) => void;
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
}

export interface PortfolioData extends PortfolioListOptions, PortfolioTotals {
  activeWallet: PortfolioWallet | undefined;
  positions: PortfolioPosition[];
  filteredPositions: PortfolioPosition[];
  stats: PortfolioStats;
  todayPnl: TodayPnl | undefined;
  effectiveCapital: number;
}

const useOpenPositions = (walletId: string): PortfolioPosition[] => {
  const refetchInterval = usePollingInterval(QUERY_CONFIG.BACKUP_POLLING_INTERVAL, { wsBacked: true });
  const prices = useOpenPositionPrices(walletId);
  const { data: executions } = trpc.trading.getTradeExecutions.useQuery(
    { walletId, ...OPEN_EXECUTIONS_QUERY_INPUT },
    { enabled: !!walletId, refetchInterval, staleTime: QUERY_CONFIG.STALE_TIME.FAST },
  );
  return useMemo(() => buildPortfolioPositions(executions ?? [], prices, prices), [executions, prices]);
};

export const usePortfolioData = (): PortfolioData => {
  const { activeWallet: storedWallet } = useActiveWallet();
  const positions = useOpenPositions(storedWallet?.id ?? '');
  const todayPnl = useTodayPnl(storedWallet?.id);

  const listOptions = useUIStore(useShallow((s): PortfolioListOptions => ({
    filterOption: s.portfolioFilterOption,
    setFilterOption: s.setPortfolioFilterOption,
    sortBy: s.portfolioSortBy,
    setSortBy: s.setPortfolioSortBy,
    viewMode: s.portfolioViewMode,
    setViewMode: s.setPortfolioViewMode,
  })));

  const { positions: filteredPositions, stats } = usePortfolioFilters(positions, listOptions.filterOption, listOptions.sortBy);

  const takerRate = getFeeRateForVipLevel(storedWallet?.marketType ?? 'FUTURES', PUBLISHED_VIP_LEVEL, 'TAKER');
  const totals = useMemo((): PortfolioTotals => ({
    stopProtectedPnl: computeStopProtectedPnl(positions, takerRate),
    tpProjectedProfit: computeTpProjectedProfit(positions, takerRate),
    totalExposure: computeTotalExposure(positions),
    totalMargin: computeTotalMargin(positions),
    totalFees: computeTotalFees(positions, takerRate),
    totalFunding: computeTotalFunding(positions),
    hasLeverage: hasLeveragedPosition(positions),
  }), [positions, takerRate]);

  const activeWallet = useMemo((): PortfolioWallet | undefined => {
    if (!storedWallet) return undefined;
    const amounts = walletAmountsOf(storedWallet);
    const spotHoldingsValue = isBinanceSpotAccount(storedWallet)
      ? positions.reduce((total, { quantity, currentPrice }) => total + quantity * currentPrice, 0)
      : 0;
    return {
      ...amounts,
      id: storedWallet.id,
      walletType: storedWallet.walletType ?? 'paper',
      walletBalance: amounts.walletBalance + spotHoldingsValue,
    };
  }, [storedWallet, positions]);

  return {
    ...listOptions,
    ...totals,
    activeWallet,
    positions,
    filteredPositions,
    stats,
    todayPnl,
    effectiveCapital: computeEffectiveCapital(activeWallet),
  };
};
