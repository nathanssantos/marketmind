import type { MarketType, PositionSide } from '@marketmind/types';
import { getDefaultFee } from '@marketmind/types';
import { calculateBreakevenPrice } from '@marketmind/utils';

export const breakevenPriceFor = (marketType: MarketType, side: PositionSide, entryPrice: number): string =>
  calculateBreakevenPrice({ entryPrice, side, takerRate: getDefaultFee(marketType, 'TAKER') }).toString();
