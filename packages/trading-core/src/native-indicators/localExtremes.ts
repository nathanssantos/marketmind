import type { Kline } from '@marketmind/types';
import { getKlineHigh, getKlineLow } from '@marketmind/types';

export type ExtremeSide = 'high' | 'low';

export const priceOnSide = (kline: Kline, side: ExtremeSide): number => (side === 'high' ? getKlineHigh(kline) : getKlineLow(kline));

export const isBeyond = (side: ExtremeSide, price: number, reference: number): boolean =>
  side === 'high' ? price > reference : price < reference;

const isReached = (side: ExtremeSide, reference: number, price: number): boolean =>
  side === 'high' ? price >= reference : price <= reference;

export interface NeighbourBars {
  left: number;
  right: number;
}

export interface PriceLine {
  length: number;
  priceAt: (index: number) => number;
}

export const priceLineOfKlines = (klines: Kline[], side: ExtremeSide): PriceLine => ({
  length: klines.length,
  priceAt: (index) => {
    const kline = klines[index];
    return kline ? priceOnSide(kline, side) : NaN;
  },
});

export const priceLineOfNumbers = (prices: readonly number[]): PriceLine => ({
  length: prices.length,
  priceAt: (index) => prices[index] ?? NaN,
});

export const isLocalExtreme = (line: PriceLine, index: number, side: ExtremeSide, { left, right }: NeighbourBars): boolean => {
  if (index < left || index >= line.length - right) return false;
  const price = line.priceAt(index);
  for (let distance = 1; distance <= left; distance += 1) {
    if (isReached(side, price, line.priceAt(index - distance))) return false;
  }
  for (let distance = 1; distance <= right; distance += 1) {
    if (isReached(side, price, line.priceAt(index + distance))) return false;
  }
  return true;
};

export const localExtremeIndices = (
  line: PriceLine,
  side: ExtremeSide,
  neighbours: NeighbourBars,
  { from, to }: { from: number; to: number } = { from: 0, to: line.length - 1 },
): number[] => {
  const indices: number[] = [];
  for (let index = Math.max(from, 0); index <= Math.min(to, line.length - 1); index += 1) {
    if (isLocalExtreme(line, index, side, neighbours)) indices.push(index);
  }
  return indices;
};
