import type { TradingSetup } from '@marketmind/types';

export const SLIPPAGE_PERCENT = 0.1;

export const priceWithSlippage = ({ entryPrice, direction }: Pick<TradingSetup, 'entryPrice' | 'direction'>): number =>
  entryPrice * (direction === 'LONG' ? (1 + SLIPPAGE_PERCENT / 100) : (1 - SLIPPAGE_PERCENT / 100));
