import type { PositionSide, ProtectionMode } from '@marketmind/types';
import type { PositionEffect } from '@renderer/utils/sizeAgainstPosition';

export type OrderSide = 'BUY' | 'SELL';
export type OrderTypeChoice = 'MARKET' | 'LIMIT';
export type DisplayedOrderType = 'MARKET' | 'LIMIT' | 'STOP';

export interface PendingOrder {
  side: OrderSide;
  price: number;
  quantity: string;
  orderType: OrderTypeChoice;
  displayedType: DisplayedOrderType;
  effect: PositionEffect;
  stopLoss?: string;
  takeProfit?: string;
  protectionMode?: ProtectionMode;
}

const QUOTE_ASSET_SUFFIX = /(USDT|USDC|FDUSD|BUSD|BTC|ETH|BNB|BRL|EUR|TRY)$/;

export const isPositive = (value: number): boolean => value > 0;

export const toPositionSide = (side: OrderSide): PositionSide => (side === 'BUY' ? 'LONG' : 'SHORT');

export const baseAssetOf = (symbol: string): string => symbol.replace(QUOTE_ASSET_SUFFIX, '');

export const percentFromEntry = (entry: number, target: number, side: OrderSide): number => {
  if (!isPositive(entry) || !isPositive(target)) return NaN;
  const raw = ((target - entry) / entry) * 100;
  return side === 'BUY' ? raw : -raw;
};

export const priceFromPercent = (entry: number, percent: number, side: OrderSide): number =>
  side === 'BUY' ? entry * (1 + percent / 100) : entry * (1 - percent / 100);

interface OrderAgainstMarket {
  orderType: OrderTypeChoice;
  isFutures: boolean;
  side: OrderSide;
  limitPrice: number;
  marketPrice: number;
}

export const displayedOrderType = ({ orderType, isFutures, side, limitPrice, marketPrice }: OrderAgainstMarket): DisplayedOrderType => {
  if (orderType === 'MARKET' || !isFutures || !isPositive(limitPrice) || !isPositive(marketPrice)) return orderType;
  const waitsAsStop = side === 'BUY' ? limitPrice > marketPrice : limitPrice < marketPrice;
  return waitsAsStop ? 'STOP' : 'LIMIT';
};

const isStopOnTheWrongSide = (stopLoss: number, reference: number, side: OrderSide): boolean =>
  !isPositive(stopLoss) || (side === 'BUY' ? stopLoss >= reference : stopLoss <= reference);

const isTargetOnTheWrongSide = (takeProfit: number, reference: number, side: OrderSide): boolean =>
  !isPositive(takeProfit) || (side === 'BUY' ? takeProfit <= reference : takeProfit >= reference);

interface DraftLeg {
  isEnabled: boolean;
  price: string;
}

interface DraftProtection {
  stopLoss: DraftLeg;
  takeProfit: DraftLeg;
  referencePrice: number;
  side: OrderSide;
  reducesPosition: boolean;
}

export interface CheckedProtection {
  stopLoss: number | null;
  takeProfit: number | null;
  isStopLossInvalid: boolean;
  isTakeProfitInvalid: boolean;
}

export const checkProtection = ({ stopLoss, takeProfit, referencePrice, side, reducesPosition }: DraftProtection): CheckedProtection => {
  const stopPrice = stopLoss.isEnabled ? parseFloat(stopLoss.price) : null;
  const targetPrice = takeProfit.isEnabled ? parseFloat(takeProfit.price) : null;
  return {
    stopLoss: stopPrice,
    takeProfit: targetPrice,
    isStopLossInvalid: stopPrice !== null && !reducesPosition && isStopOnTheWrongSide(stopPrice, referencePrice, side),
    isTakeProfitInvalid: targetPrice !== null && !reducesPosition && isTargetOnTheWrongSide(targetPrice, referencePrice, side),
  };
};

interface ProtectionToSend {
  stopLoss: DraftLeg;
  takeProfit: DraftLeg;
  isOco: boolean;
}

export const protectionToSend = ({ stopLoss, takeProfit, isOco }: ProtectionToSend): Pick<PendingOrder, 'stopLoss' | 'takeProfit' | 'protectionMode'> => {
  if (!stopLoss.isEnabled && !takeProfit.isEnabled) return {};
  return {
    ...(stopLoss.isEnabled ? { stopLoss: parseFloat(stopLoss.price).toString() } : {}),
    ...(takeProfit.isEnabled ? { takeProfit: parseFloat(takeProfit.price).toString() } : {}),
    protectionMode: isOco ? 'OCO' : 'INDEPENDENT',
  };
};

export const priceAfterStep = (price: string, step: number, fallback: number): number | null => {
  const base = parseFloat(price) || fallback;
  return isPositive(base) ? base + step : null;
};
