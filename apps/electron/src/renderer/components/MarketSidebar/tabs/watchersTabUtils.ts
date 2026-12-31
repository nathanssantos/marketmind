import type { MarketType } from '@marketmind/types';
import { sortRows, type RowComparators, type SortDirection } from '@renderer/components/Trading/tradingTableSort';

export interface WatcherSortable {
  symbol: string;
  interval: string;
  marketType: MarketType;
  profileName?: string;
}

const COMPARATORS: RowComparators<WatcherSortable> = {
  symbol: (a, b) => a.symbol.localeCompare(b.symbol),
  interval: (a, b) => a.interval.localeCompare(b.interval),
  type: (a, b) => a.marketType.localeCompare(b.marketType),
  profile: (a, b) => (a.profileName ?? '').localeCompare(b.profileName ?? ''),
};

export const sortWatchers = <T extends WatcherSortable>(watchers: T[], sortKey: string, sortDirection: SortDirection): T[] =>
  sortRows(watchers, COMPARATORS, { key: sortKey, direction: sortDirection });

export const formatSuggestionPrice = (price: string): string => {
  const num = Number(price);
  return num >= 1 ? num.toFixed(2) : num.toPrecision(4);
};
