import type { MarketType } from '@marketmind/types';
import { CAPITAL_RULES } from '@marketmind/types';

export interface SymbolMinRequired {
  minNotional: number;
  minQty: number;
  price: number;
}

export const getDefaultMinNotional = (marketType: MarketType): number =>
  marketType === 'FUTURES' ? CAPITAL_RULES.MIN_NOTIONAL_FUTURES : CAPITAL_RULES.MIN_NOTIONAL_SPOT;

export const calculateMinRequiredForSymbol = (symbol: SymbolMinRequired): number =>
  Math.max(symbol.minNotional, symbol.minQty * symbol.price) * CAPITAL_RULES.SAFETY_MARGIN;
