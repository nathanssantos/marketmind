import type { Kline, PivotPoint } from '@marketmind/types';
import { localExtremeIndices, priceLineOfKlines, type ExtremeSide } from './localExtremes';
import { swingPointsOf } from './swingPoints';

const DEFAULT_PIVOT_LOOKBACK = 5;
const DEFAULT_PIVOT_LOOKAHEAD = 2;

const pivotsOnSide = (klines: Kline[], side: ExtremeSide, left: number, right: number): PivotPoint[] =>
  swingPointsOf(klines, localExtremeIndices(priceLineOfKlines(klines, side), side, { left, right }), side)
    .map(({ index, price, timestamp, type }) => ({ index, price, openTime: timestamp, type }));

export const findPivotPoints = (
  klines: Kline[],
  lookback: number = DEFAULT_PIVOT_LOOKBACK,
  lookahead: number = DEFAULT_PIVOT_LOOKAHEAD,
): PivotPoint[] =>
  [...pivotsOnSide(klines, 'high', lookback, lookahead), ...pivotsOnSide(klines, 'low', lookback, lookahead)]
    .sort((first, second) => first.index - second.index);
