import type { PositionSide, MarketType } from '@marketmind/types';

export interface PortfolioPosition {
  symbol: string;
  side: PositionSide;
  quantity: number;
  avgPrice: number;
  currentPrice: number;
  pnl: number;
  pnlPercent: number;
  stopLoss?: number;
  takeProfit?: number;
  setupType?: string;
  openedAt: Date;
  id: string;
  status: 'open' | 'pending';
  marketType?: MarketType;
  isAutoTrade?: boolean;
  count: number;
  leverage: number;
  entryFee: number;
  notionalWithUnknownEntryFee?: number;
  accumulatedFunding?: number;
}
