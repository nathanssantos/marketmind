import type { MarketType } from '@marketmind/types';
import { useMemo } from 'react';
import { useActiveChartSymbols } from '../../hooks/useActiveChartSymbols';
import { useActiveWallet } from '../../hooks/useActiveWallet';
import { useBackendCustomSymbols } from '../../hooks/useBackendCustomSymbols';
import { useSearchSymbols } from '../../hooks/useSearchSymbols';
import { POPULAR_SYMBOLS, type SymbolInfo } from './popularSymbols';
import { describeSymbols, openPositionsFirst } from './symbolSections';
import { useOpenPositionSymbols } from './useOpenPositionSymbols';

const SEARCH_MIN_LENGTH = 2;
const SYMBOLS_SHOWN = 20;

interface SymbolSectionsInput {
  value: string;
  searchQuery: string;
  marketType: MarketType;
}

export interface SymbolSections {
  isSearching: boolean;
  isLoading: boolean;
  isEmpty: boolean;
  openPositionSymbols: Set<string>;
  found: SymbolInfo[];
  openPositions: SymbolInfo[];
  activeCharts: SymbolInfo[];
  popular: SymbolInfo[];
  custom: { symbol: string; name: string }[];
}

export const useSymbolSections = ({ value, searchQuery, marketType }: SymbolSectionsInput): SymbolSections => {
  const { activeWalletId } = useActiveWallet();
  const openPositionSymbols = useOpenPositionSymbols(activeWalletId);
  const activeChartSymbols = useActiveChartSymbols();
  const { customSymbols } = useBackendCustomSymbols();
  const { data: searchResults, isLoading } = useSearchSymbols(searchQuery, marketType);

  const isFutures = marketType === 'FUTURES';
  const isSearching = searchQuery.length >= SEARCH_MIN_LENGTH;

  const found = useMemo((): SymbolInfo[] => {
    if (!searchResults) return POPULAR_SYMBOLS;
    const results: SymbolInfo[] = isFutures
      ? searchResults.map((info) => ({ ...info, displayName: `${info.displayName} FUTURES` }))
      : searchResults;
    return openPositionsFirst(results, openPositionSymbols);
  }, [searchResults, isFutures, openPositionSymbols]);

  const openPositions = useMemo(() => describeSymbols(openPositionSymbols), [openPositionSymbols]);

  const activeCharts = useMemo(() => {
    const others = Array.from(activeChartSymbols).filter((symbol) => symbol !== value && !openPositionSymbols.has(symbol));
    return describeSymbols(others);
  }, [activeChartSymbols, value, openPositionSymbols]);

  const popular = useMemo(() => {
    if (openPositions.length === 0 && activeCharts.length === 0) return POPULAR_SYMBOLS;
    const listedAbove = new Set([...openPositionSymbols, ...activeChartSymbols]);
    return POPULAR_SYMBOLS.filter(({ symbol }) => !listedAbove.has(symbol));
  }, [openPositions, activeCharts, openPositionSymbols, activeChartSymbols]);

  const shownCount = isSearching ? found.length : openPositions.length + activeCharts.length + popular.length;

  return {
    isSearching,
    isLoading,
    isEmpty: shownCount === 0,
    openPositionSymbols,
    found: found.slice(0, SYMBOLS_SHOWN),
    openPositions,
    activeCharts,
    popular: popular.slice(0, SYMBOLS_SHOWN),
    custom: customSymbols.data ?? [],
  };
};
