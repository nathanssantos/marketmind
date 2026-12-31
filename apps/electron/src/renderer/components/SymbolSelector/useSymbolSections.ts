import type { AssetClass, MarketType } from '@marketmind/types';
import { useMemo } from 'react';
import { useActiveChartSymbols } from '../../hooks/useActiveChartSymbols';
import { useActiveWallet } from '../../hooks/useActiveWallet';
import { useSearchSymbols } from '../../hooks/useSearchSymbols';
import type { SymbolInfo } from './popularSymbols';
import { describeSymbols, openPositionsFirst, popularSymbolsOf } from './symbolSections';
import { useOpenPositionSymbols } from './useOpenPositionSymbols';

const SEARCH_MIN_LENGTH = 2;
const SYMBOLS_SHOWN = 20;

interface SymbolSectionsInput {
  value: string;
  searchQuery: string;
  marketType: MarketType;
  assetClass: AssetClass;
}

interface SymbolSections {
  isSearching: boolean;
  isLoading: boolean;
  isEmpty: boolean;
  openPositionSymbols: Set<string>;
  found: SymbolInfo[];
  openPositions: SymbolInfo[];
  activeCharts: SymbolInfo[];
  popular: SymbolInfo[];
}

export const useSymbolSections = ({ value, searchQuery, marketType, assetClass }: SymbolSectionsInput): SymbolSections => {
  const { activeWalletId } = useActiveWallet();
  const openPositionSymbols = useOpenPositionSymbols(activeWalletId);
  const activeChartSymbols = useActiveChartSymbols();
  const { data: searchResults, isLoading } = useSearchSymbols(searchQuery, marketType, assetClass);

  const isFutures = marketType === 'FUTURES';
  const isStocks = assetClass === 'STOCKS';
  const isSearching = searchQuery.length >= SEARCH_MIN_LENGTH;

  const found = useMemo((): SymbolInfo[] => {
    if (!searchResults) return popularSymbolsOf({ isStocks });
    const results: SymbolInfo[] = isFutures
      ? searchResults.map((info) => ({ ...info, displayName: `${info.displayName} FUTURES` }))
      : searchResults;
    return openPositionsFirst(results, openPositionSymbols);
  }, [searchResults, isFutures, isStocks, openPositionSymbols]);

  const openPositions = useMemo(
    () => describeSymbols(openPositionSymbols, { isFutures, isStocks }),
    [openPositionSymbols, isFutures, isStocks],
  );

  const activeCharts = useMemo(() => {
    const others = Array.from(activeChartSymbols).filter((symbol) => symbol !== value && !openPositionSymbols.has(symbol));
    return describeSymbols(others, { isFutures, isStocks });
  }, [activeChartSymbols, value, openPositionSymbols, isFutures, isStocks]);

  const popular = useMemo(() => {
    const symbols = popularSymbolsOf({ isStocks });
    if (openPositions.length === 0 && activeCharts.length === 0) return symbols;
    const listedAbove = new Set([...openPositionSymbols, ...activeChartSymbols]);
    return symbols.filter(({ symbol }) => !listedAbove.has(symbol));
  }, [isStocks, openPositions, activeCharts, openPositionSymbols, activeChartSymbols]);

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
  };
};
