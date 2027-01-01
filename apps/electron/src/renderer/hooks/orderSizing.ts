import { FUTURES_DEFAULTS } from '@marketmind/types';
import { roundTradingQty } from '@marketmind/utils';

export interface OrderQuantityParams {
  balance: number;
  leverage: number;
  isFutures: boolean;
  sizePercent: number;
  price: number;
  stepSize: number;
  takerFee?: number;
}

export const computeOrderQuantity = (params: OrderQuantityParams): string => {
  const { balance, leverage, isFutures, sizePercent, price, stepSize } = params;
  const takerFee = params.takerFee ?? FUTURES_DEFAULTS.TAKER_FEE;

  if (balance <= 0 || price <= 0 || leverage <= 0) return roundTradingQty(0, stepSize > 0 ? stepSize : undefined);

  const pct = sizePercent / 100;
  const marginRate = isFutures ? 1 / leverage : 1;
  const notionalMax = balance / (marginRate + takerFee);
  const qty = (notionalMax * pct) / price;

  return roundTradingQty(qty, stepSize > 0 ? stepSize : undefined);
};

export const shareOfHolding = ({ held, sizePercent, stepSize }: { held: number; sizePercent: number; stepSize: number }): string =>
  roundTradingQty(held * (sizePercent / 100), stepSize > 0 ? stepSize : undefined);
