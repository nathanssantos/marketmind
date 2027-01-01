import type { PositionSide } from '@marketmind/types';

const DECIMALS_SHOWN = 6;

export const profitPercentOf = (direction: PositionSide, avgEntryPrice: number, currentPrice: number): number =>
  direction === 'LONG'
    ? (currentPrice - avgEntryPrice) / avgEntryPrice
    : (avgEntryPrice - currentPrice) / avgEntryPrice;

export const sixDecimals = (value: number): string => value.toFixed(DECIMALS_SHOWN);
