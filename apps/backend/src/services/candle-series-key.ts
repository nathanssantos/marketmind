import type { MarketType } from '@marketmind/types';

export interface CandleSeriesKey {
  symbol: string;
  interval: string;
  marketType: MarketType;
}

export const candleSeriesId = ({ symbol, interval, marketType }: CandleSeriesKey): string => `${marketType}:${symbol}:${interval}`;
