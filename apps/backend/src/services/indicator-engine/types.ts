import type { Kline } from '@marketmind/types';

export interface ScreenerTickerData {
  priceChange: number;
  priceChangePercent: number;
  lastPrice: number;
  volume: number;
  quoteVolume: number;
}

export interface ScreenerExtraData {
  marketCapRank?: number | null;
  btcKlines?: Kline[];
  fundingRate?: number | null;
}
