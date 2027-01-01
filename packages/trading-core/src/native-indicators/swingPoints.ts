import type { Kline } from '@marketmind/types';
import { localExtremeIndices, priceLineOfKlines, priceOnSide, type ExtremeSide } from './localExtremes';

const DEFAULT_SWING_LOOKBACK = 5;

export interface SwingPoint {
  index: number;
  type: ExtremeSide;
  price: number;
  timestamp: number;
}

export interface SwingPointsResult {
  swingHighs: (number | null)[];
  swingLows: (number | null)[];
  swingPoints: SwingPoint[];
}

export const swingPointAt = (klines: Kline[], index: number, type: ExtremeSide): SwingPoint | null => {
  const kline = klines[index];
  return kline ? { index, type, price: priceOnSide(kline, type), timestamp: kline.openTime } : null;
};

export const swingPointsOf = (klines: Kline[], indices: number[], type: ExtremeSide): SwingPoint[] =>
  indices.flatMap((index) => swingPointAt(klines, index, type) ?? []);

export const calculateSwingPoints = (klines: Kline[], lookback: number = DEFAULT_SWING_LOOKBACK): SwingPointsResult => {
  if (lookback <= 0) return { swingHighs: [], swingLows: [], swingPoints: [] };

  const neighbours = { left: lookback, right: lookback };
  const pointsOn = (side: ExtremeSide): SwingPoint[] =>
    swingPointsOf(klines, localExtremeIndices(priceLineOfKlines(klines, side), side, neighbours), side);
  const pricesByCandle = (points: SwingPoint[]): (number | null)[] => {
    const prices = new Array<number | null>(klines.length).fill(null);
    for (const { index, price } of points) prices[index] = price;
    return prices;
  };
  const highs = pointsOn('high');
  const lows = pointsOn('low');

  return {
    swingHighs: pricesByCandle(highs),
    swingLows: pricesByCandle(lows),
    swingPoints: [...highs, ...lows].sort((first, second) => first.index - second.index),
  };
};
