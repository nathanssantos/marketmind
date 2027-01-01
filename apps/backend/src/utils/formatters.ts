import type { PositionSide } from '@marketmind/types';
export { formatPrice } from '@marketmind/utils';

const STORED_DECIMALS = 8;
const STEP_COUNT_PRECISION = 1e10;

const withoutTrailingZeros = (digits: string): string => {
  let end = digits.length;
  while (digits[end - 1] === '0') end--;
  return digits.slice(0, end);
};

export const roundToDecimals = (value: number, decimals = STORED_DECIMALS): number => {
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
  const priceDiff = roundToDecimals(exitPrice - entryPrice);
  const grossPnl = roundToDecimals(priceDiff * quantity);
  return side === 'LONG' ? grossPnl : -grossPnl;
};

export const calculateNotional = (price: number, quantity: number): number =>
  roundToDecimals(price * quantity);

export const formatNumberForBinance = (value: number, precision = STORED_DECIMALS): string => {
  if (value === 0) return '0';
  if (!Number.isFinite(value)) return '0';

  const fixed = value.toFixed(precision);

  if (!fixed.includes('.')) return fixed;

  const trimmed = withoutTrailingZeros(fixed);
  return trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed;
};

const MAX_INCREMENT_DECIMALS = 12;

const decimalPlacesOf = (increment: number): number => {
  const [, fraction = ''] = increment.toFixed(MAX_INCREMENT_DECIMALS).split('.');
  return withoutTrailingZeros(fraction).length;
};

export const formatQuantityForBinance = (quantity: number, stepSize?: string): string => {
  if (!stepSize) {
    return formatNumberForBinance(quantity);
  }

  const stepSizeNum = parseFloat(stepSize);
  if (stepSizeNum === 0 || !Number.isFinite(stepSizeNum)) {
    return formatNumberForBinance(quantity);
  }

  const precision = decimalPlacesOf(stepSizeNum);

  const rawSteps = quantity / stepSizeNum;
  const rounded = Math.round(rawSteps * STEP_COUNT_PRECISION) / STEP_COUNT_PRECISION;
  const adjusted = Math.floor(rounded) * stepSizeNum;

  return formatNumberForBinance(adjusted, precision);
};

export const formatPriceForBinance = (price: number, tickSize?: string): string => {
  if (!tickSize) {
    return formatNumberForBinance(price);
  }

  const tickSizeNum = parseFloat(tickSize);
  if (tickSizeNum === 0 || !Number.isFinite(tickSizeNum)) {
    return formatNumberForBinance(price);
  }

  const precision = decimalPlacesOf(tickSizeNum);

  const adjusted = Math.round(price / tickSizeNum) * tickSizeNum;

  return formatNumberForBinance(adjusted, precision);
};
