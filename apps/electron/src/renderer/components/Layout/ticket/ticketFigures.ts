import { calculateLiquidationPrice, type MaintenanceMarginBracket } from '@marketmind/types';
import type { TicketAssetProfile } from '@renderer/hooks/useTicketAssetProfile';
import { isPositive, toPositionSide, type CheckedProtection, type OrderSide } from './ticketOrder';

export interface LiquidationInput {
  profile: TicketAssetProfile;
  side: OrderSide;
  price: number;
  quantity: number;
  leverage: number;
  brackets: MaintenanceMarginBracket[] | undefined;
}

export const NO_LIQUIDATION = 0;

export const liquidationOf = ({ profile, side, price, quantity, leverage, brackets }: LiquidationInput): number =>
  profile.showsLiquidation && leverage > 1
    ? calculateLiquidationPrice({ entryPrice: price, quantity, leverage, side: toPositionSide(side), brackets })
    : NO_LIQUIDATION;

interface RiskInput {
  price: number;
  quantity: number;
  stopLoss: number;
  balance: number;
  takerFee: number;
}

const riskPercentOf = ({ price, quantity, stopLoss, balance, takerFee }: RiskInput): number | null => {
  if (!isPositive(balance)) return null;
  const lossAtStop = Math.abs(price - stopLoss) * quantity;
  const feesBothWays = (price * quantity + stopLoss * quantity) * takerFee;
  return ((lossAtStop + feesBothWays) / balance) * 100;
};

const riskRewardOf = ({ price, stopLoss, takeProfit }: { price: number; stopLoss: number; takeProfit: number }): number | null => {
  const risk = Math.abs(price - stopLoss);
  return risk > 0 ? Math.abs(takeProfit - price) / risk : null;
};

interface OrderRiskInput {
  protection: CheckedProtection;
  hasReferencePrice: boolean;
  price: number;
  quantity: number;
  balance: number;
  takerFee: number;
}

interface OrderRisk {
  riskPercent: number | null;
  riskReward: number | null;
}

export const riskOf = ({ protection, hasReferencePrice, price, ...order }: OrderRiskInput): OrderRisk => {
  const { stopLoss, takeProfit, isStopLossInvalid, isTakeProfitInvalid } = protection;
  if (stopLoss === null || isStopLossInvalid || !hasReferencePrice) return { riskPercent: null, riskReward: null };
  return {
    riskPercent: riskPercentOf({ price, stopLoss, ...order }),
    riskReward: takeProfit === null || isTakeProfitInvalid ? null : riskRewardOf({ price, stopLoss, takeProfit }),
  };
};
