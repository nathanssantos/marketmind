import type { MarketType } from './futures';

export interface FeeParams {
  marketType: MarketType;
  useBnbDiscount?: boolean;
  vipLevel?: number;
}




export type FeeOrderType = 'MAKER' | 'TAKER';

export interface MarketFees {
  maker: number;
  taker: number;
}


