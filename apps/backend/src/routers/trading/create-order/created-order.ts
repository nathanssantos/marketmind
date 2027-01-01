import type { MarketType } from '@marketmind/types';
import type { TradeExecution } from '../../../db/schema';

export interface CreatedOrder {
  orderId: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  type: string;
  status: string;
  price?: string | null;
  quantity?: string | null;
  executedQty?: string | null;
  marketType: MarketType;
  walletId: string;
  openExecutions: TradeExecution[];
  protectionErrors?: string[];
}
