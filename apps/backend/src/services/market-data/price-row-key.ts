import type { MarketType } from '@marketmind/types';

const FUTURES_PRICE_ROW_SUFFIX = '_FUTURES';

export const priceRowKey = (symbol: string, marketType: MarketType): string =>
  marketType === 'FUTURES' ? `${symbol}${FUTURES_PRICE_ROW_SUFFIX}` : symbol;
