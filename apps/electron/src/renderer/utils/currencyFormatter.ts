import { CURRENCY_SYMBOLS, DEFAULT_CURRENCY } from '@marketmind/types';

export const getCurrencySymbol = (currency: string = DEFAULT_CURRENCY): string =>
  (CURRENCY_SYMBOLS as Partial<Record<string, string>>)[currency] ?? '$';

export const formatWalletCurrency = (value: number, currency: string = DEFAULT_CURRENCY): string => {
  const symbol = getCurrencySymbol(currency);
  return `${symbol}${Math.abs(value).toFixed(2)}`;
};

export const formatWalletCurrencyWithSign = (value: number, currency: string = DEFAULT_CURRENCY): string => {
  const symbol = getCurrencySymbol(currency);
  const sign = value >= 0 ? '+' : '-';
  return `${sign}${symbol}${Math.abs(value).toFixed(2)}`;
};

export const formatSignedPercent = (percent: number, decimals = 2): string =>
  `${percent >= 0 ? '+' : ''}${percent.toFixed(decimals)}%`;

export const UTC_DAY_FORMAT = { month: 'short', day: 'numeric', timeZone: 'UTC' } as const;

export const formatRatio = (ratio: number | null, decimals = 2): string => (ratio === null ? '∞' : ratio.toFixed(decimals));

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export const formatBRL = (value: number): string => brlFormatter.format(value);

const AMOUNT_FORMAT = { minimumFractionDigits: 2, maximumFractionDigits: 2 } as const;

export const formatAmount = (value: number): string => value.toLocaleString(undefined, AMOUNT_FORMAT);

export const formatSignedAmount = (value: number): string => `${value > 0 ? '+' : ''}${formatAmount(value)}`;

export const formatCurrencyAmount = (value: number, currency: string): string => `${currency} ${formatAmount(value)}`;
