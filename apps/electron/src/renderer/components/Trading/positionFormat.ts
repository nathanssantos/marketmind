import { formatAmount } from '@renderer/utils/currencyFormatter';
import type { PortfolioPosition } from './portfolioTypes';

const QUANTITY_DECIMALS = 8;

export const exposureOf = ({ avgPrice, quantity }: PortfolioPosition): number => avgPrice * quantity;

export const formatPositionQuantity = (quantity: number): string => quantity.toFixed(QUANTITY_DECIMALS);

export const formatPnlWithPercent = (pnl: number, percent: number): string => {
  const sign = pnl >= 0 ? '+' : '';
  return `${sign}${formatAmount(pnl)} (${sign}${percent.toFixed(2)}%)`;
};

export const formatPositionPnl = ({ pnl, pnlPercent }: PortfolioPosition): string => formatPnlWithPercent(pnl, pnlPercent);

export const autoTradeOfPosition = ({ id, symbol, isAutoTrade }: PortfolioPosition): { executionId: string; symbol: string } | undefined =>
  isAutoTrade ? { executionId: id, symbol } : undefined;
