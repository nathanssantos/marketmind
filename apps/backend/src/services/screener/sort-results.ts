import type { ScreenerConfig, ScreenerResultRow, ScreenerSortField } from '@marketmind/types';
import { SORT_FALLBACK } from './constants';

const SORT_VALUES: Record<Exclude<ScreenerSortField, 'symbol'>, (row: ScreenerResultRow) => number> = {
  price: (row) => row.price,
  priceChange24h: (row) => row.priceChangePercent24h,
  volume24h: (row) => row.volume24h,
  marketCapRank: (row) => row.marketCapRank ?? SORT_FALLBACK.MARKET_CAP_RANK,
  rsi: (row) => row.indicators['RSI'] ?? SORT_FALLBACK.RSI,
  adx: (row) => row.indicators['ADX'] ?? 0,
  atrPercent: (row) => row.indicators['ATR_PERCENT'] ?? 0,
  compositeScore: (row) => row.compositeScore,
  volumeRatio: (row) => row.indicators['VOLUME_RATIO'] ?? 0,
  quoteVolume24h: (row) => row.quoteVolume24h,
};

export const sortResults = (
  results: ScreenerResultRow[],
  { sortBy = 'compositeScore', sortDirection = 'desc' }: Pick<ScreenerConfig, 'sortBy' | 'sortDirection'>,
): ScreenerResultRow[] => {
  const ascending = (left: ScreenerResultRow, right: ScreenerResultRow): number => {
    if (sortBy === 'symbol') return left.symbol.localeCompare(right.symbol);
    const valueOf = SORT_VALUES[sortBy];
    return valueOf(left) - valueOf(right);
  };
  const sign = sortDirection === 'asc' ? 1 : -1;
  return [...results].sort((left, right) => sign * ascending(left, right));
};
