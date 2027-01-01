import type { MarketType } from '@marketmind/types';

export const MARKET_TYPE_LABEL_KEYS: Record<MarketType, string> = {
  SPOT: 'trading.wallets.marketSpot',
  FUTURES: 'trading.wallets.marketFutures',
};

export const MARKET_TYPES: MarketType[] = ['SPOT', 'FUTURES'];
