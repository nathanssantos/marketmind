import type { MarketType } from '@marketmind/types';

export interface TrailingKlineStream {
  marketType: MarketType;
  symbol: string;
  interval: string;
}

export const TRAILING_STOP_KLINES_READ = 100;
