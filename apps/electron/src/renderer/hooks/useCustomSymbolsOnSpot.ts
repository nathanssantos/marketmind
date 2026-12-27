import { useEffect } from 'react';
import type { MarketType } from '@marketmind/types';
import { useLayoutStore } from '../store/layoutStore';
import { useChartPref } from '../store/preferencesStore';
import { trpc } from '../utils/trpc';
import { useBackendCustomSymbols } from './useBackendCustomSymbols';

const SYMBOL_SEARCH_MAX_LENGTH = 20;

export const useCustomSymbolsOnSpot = (): void => {
  const { customSymbols } = useBackendCustomSymbols();
  const { searchSymbols } = trpc.useUtils().kline;
  const symbolTabs = useLayoutStore((s) => s.symbolTabs);
  const [chartSymbol] = useChartPref('symbol', '');
  const [chartMarketType, setChartMarketType] = useChartPref<MarketType>('marketType', 'FUTURES');

  useEffect(() => {
    const customNames = new Set((customSymbols.data ?? []).map((cs) => cs.symbol.toUpperCase()));
    const openedOnFutures = [
      ...symbolTabs.filter((tab) => tab.marketType === 'FUTURES').map((tab) => tab.symbol),
      ...(chartMarketType === 'FUTURES' ? [chartSymbol] : []),
    ];
    const candidates = new Set(openedOnFutures.filter((symbol) => customNames.has(symbol.toUpperCase())));
    let isStale = false;

    const moveToSpotUnlessListedOnFutures = async (symbol: string): Promise<void> => {
      const name = symbol.toUpperCase();
      const matches = await searchSymbols.fetch({
        query: name.slice(0, SYMBOL_SEARCH_MAX_LENGTH),
        marketType: 'FUTURES',
        assetClass: 'CRYPTO',
      });
      const isListedOnFutures = matches.some((match) => match.symbol === name && !('isCustom' in match));
      if (isStale || isListedOnFutures) return;

      const { symbolTabs: openTabs, updateTabSymbol } = useLayoutStore.getState();
      for (const tab of openTabs) if (tab.symbol === symbol) updateTabSymbol(tab.id, symbol, 'SPOT');
      if (chartSymbol === symbol) setChartMarketType('SPOT');
    };

    for (const symbol of candidates) {
      moveToSpotUnlessListedOnFutures(symbol).catch((error: unknown) => {
        console.warn(`Could not check whether ${symbol} is listed on futures, keeping its market`, error);
      });
    }

    return () => {
      isStale = true;
    };
  }, [customSymbols.data, symbolTabs, chartSymbol, chartMarketType, setChartMarketType, searchSymbols]);
};
