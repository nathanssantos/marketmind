export interface AggTrade {
  tradeId: number;
  symbol: string;
  price: number;
  quantity: number;
  quoteQuantity: number;
  isBuyerMaker: boolean;
  timestamp: number;
  marketType: 'FUTURES' | 'SPOT';
}

export interface BookTickerUpdate {
  symbol: string;
  bidPrice: number;
  bidQty: number;
  askPrice: number;
  askQty: number;
  microprice: number;
  spread: number;
  spreadPercent: number;
  timestamp: number;
}

export interface MarkPriceUpdate {
  symbol: string;
  markPrice: number;
  indexPrice: number;
  estimatedSettlePrice: number;
  fundingRate: number;
  nextFundingTime: number;
  timestamp: number;
}

export interface DepthLevel {
  price: number;
  quantity: number;
}

export interface DepthUpdate {
  symbol: string;
  bids: DepthLevel[];
  asks: DepthLevel[];
  lastUpdateId: number;
  timestamp: number;
}

export interface OrderFlowSnapshot {
  cvd: number;
  imbalanceRatio: number;
  microprice: number;
  spread: number;
  spreadPercent: number;
  largeBuyVol: number;
  largeSellVol: number;
  absorptionScore: number;
  exhaustionScore: number;
  timestamp: number;
}

export interface VolumeProfileLevel {
  price: number;
  volume: number;
  buyVolume: number;
  sellVolume: number;
}

export interface VolumeProfile {
  levels: VolumeProfileLevel[];
  poc: number;
  valueAreaHigh: number;
  valueAreaLow: number;
}
