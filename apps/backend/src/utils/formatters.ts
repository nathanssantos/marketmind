import type { PositionSide } from '@marketmind/types';
export { formatPrice } from '@marketmind/utils';

export const roundToDecimals = (value: number, decimals: number = 8): number => {
  if (!Number.isFinite(value)) return 0;
  const multiplier = Math.pow(10, decimals);
  return Math.round(value * multiplier) / multiplier;
};

export const calculateGrossPnl = (
  entryPrice: number,
  exitPrice: number,
  quantity: number,
  side: PositionSide
): number => {
  const priceDiff = roundToDecimals(exitPrice - entryPrice, 8);
  const grossPnl = roundToDecimals(priceDiff * quantity, 8);
  return side === 'LONG' ? grossPnl : -grossPnl;
};

export const calculateNotional = (price: number, quantity: number): number =>
  roundToDecimals(price * quantity, 8);

export const formatNumberForBinance = (value: number, precision: number = 8): string => {
  if (value === 0) return '0';
  if (!Number.isFinite(value)) return '0';

  const fixed = value.toFixed(precision);

  if (!fixed.includes('.')) return fixed;

  const trimmed = fixed.replace(/\.?0+$/, '');
  return trimmed || '0';
};

const MAX_INCREMENT_DECIMALS = 12;

const decimalPlacesOf = (increment: number): number => {
  const [, fraction = ''] = increment.toFixed(MAX_INCREMENT_DECIMALS).split('.');
  return fraction.replace(/0+$/, '').length;
};

export const formatQuantityForBinance = (quantity: number, stepSize?: string): string => {
  if (!stepSize) {
    return formatNumberForBinance(quantity, 8);
  }

  const stepSizeNum = parseFloat(stepSize);
  if (stepSizeNum === 0 || !Number.isFinite(stepSizeNum)) {
    return formatNumberForBinance(quantity, 8);
  }

  const precision = decimalPlacesOf(stepSizeNum);

  const rawSteps = quantity / stepSizeNum;
  const rounded = Math.round(rawSteps * 1e10) / 1e10;
  const adjusted = Math.floor(rounded) * stepSizeNum;

  return formatNumberForBinance(adjusted, precision);
};

export const formatPriceForBinance = (price: number, tickSize?: string): string => {
  if (!tickSize) {
    return formatNumberForBinance(price, 8);
  }

  const tickSizeNum = parseFloat(tickSize);
  if (tickSizeNum === 0 || !Number.isFinite(tickSizeNum)) {
    return formatNumberForBinance(price, 8);
  }

  const precision = decimalPlacesOf(tickSizeNum);

  const adjusted = Math.round(price / tickSizeNum) * tickSizeNum;

  return formatNumberForBinance(adjusted, precision);
};
