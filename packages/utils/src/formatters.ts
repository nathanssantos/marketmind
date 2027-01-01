export interface FormatPriceOptions {
  decimals?: number;
}

export interface FormatPriceDisplayOptions {
  abbreviated?: boolean;
}

const MILLION = 1_000_000;
const THOUSAND = 1_000;
const SMALLEST_FOUR_DECIMAL_PRICE = 0.01;

const WHOLE_PRICE_DECIMALS = 2;
const FRACTIONAL_PRICE_DECIMALS = 6;
const SMALL_PRICE_DECIMALS = 4;
const TINY_PRICE_DECIMALS = 8;

export const formatPrice = (value: number, { decimals }: FormatPriceOptions = {}): string =>
  value.toFixed(decimals ?? (Math.abs(value) >= 1 ? WHOLE_PRICE_DECIMALS : FRACTIONAL_PRICE_DECIMALS));

export const formatPriceDisplay = (value: number, { abbreviated = true }: FormatPriceDisplayOptions = {}): string => {
  const size = Math.abs(value);
  if (abbreviated && size >= MILLION) return `${(value / MILLION).toFixed(WHOLE_PRICE_DECIMALS)}M`;
  if (abbreviated && size >= THOUSAND) return `${(value / THOUSAND).toFixed(WHOLE_PRICE_DECIMALS)}K`;
  if (size >= 1) return value.toFixed(WHOLE_PRICE_DECIMALS);
  return value.toFixed(size >= SMALLEST_FOUR_DECIMAL_PRICE ? SMALL_PRICE_DECIMALS : TINY_PRICE_DECIMALS);
};
