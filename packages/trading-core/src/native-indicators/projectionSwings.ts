import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { FRACTAL_WIDTHS_NARROWEST_FIRST } from '../constants/fractals';
import { calculateATR } from './atr';
import { isBeyond, localExtremeIndices, priceLineOfKlines, type ExtremeSide } from './localExtremes';
import { swingPointAt, swingPointsOf, type SwingPoint } from './swingPoints';

export type SwingRange = 'extended' | 'nearest';

export interface SwingSearch {
  klines: Kline[];
  endIndex: number;
  lookback: number;
  range: SwingRange;
}

const MIN_CANDLES = 20;
const EDGE_CANDLES = 5;
const PIVOT_NEIGHBOURS = { left: 2, right: 2 };
const SWING_ATR_PERIOD = 14;
const SWING_ATR_MULTIPLIER = 2;
const SWING_PRICE_SHARE_WITHOUT_ATR = 0.03;
const MIN_POINTS_FOR_A_TREND = 2;

const OPPOSITE_SIDE: Record<ExtremeSide, ExtremeSide> = { high: 'low', low: 'high' };

const firstIndexOf = ({ endIndex, lookback }: Pick<SwingSearch, 'endIndex' | 'lookback'>): number => Math.max(0, endIndex - lookback);

const mostExtremePoint = (points: SwingPoint[], side: ExtremeSide): SwingPoint | null =>
  points.reduce<SwingPoint | null>((best, point) => (!best || isBeyond(side, point.price, best.price) ? point : best), null);

const mostExtremeCandle = (klines: Kline[], from: number, to: number, side: ExtremeSide): SwingPoint | null => {
  const line = priceLineOfKlines(klines, side);
  let best = from;
  for (let index = from + 1; index <= Math.min(to, klines.length - 1); index += 1) {
    if (isBeyond(side, line.priceAt(index), line.priceAt(best))) best = index;
  }
  return swingPointAt(klines, best, side);
};

const pivotsBefore = (klines: Kline[], endIndex: number, lookback: number, side: ExtremeSide): SwingPoint[] =>
  swingPointsOf(klines, localExtremeIndices(priceLineOfKlines(klines, side), side, PIVOT_NEIGHBOURS, {
    from: firstIndexOf({ endIndex, lookback }) + EDGE_CANDLES,
    to: endIndex - EDGE_CANDLES,
  }), side);

const smallestSwingWorthUsing = (klines: Kline[], endIndex: number): number => {
  const atr = calculateATR(klines.slice(0, endIndex + 1), SWING_ATR_PERIOD).at(-1);
  if (atr) return atr * SWING_ATR_MULTIPLIER;
  const kline = klines[endIndex];
  return kline ? getKlineClose(kline) * SWING_PRICE_SHARE_WITHOUT_ATR : NaN;
};

const lastOrMoreExtremePrevious = (points: SwingPoint[], side: ExtremeSide): SwingPoint | null => {
  const last = points.at(-1);
  const previous = points[points.length - 2];
  if (!last) return null;
  return previous && isBeyond(side, previous.price, last.price) ? previous : last;
};

const findSignificantSwing = ({ klines, endIndex, lookback, range }: SwingSearch, side: ExtremeSide): SwingPoint | null => {
  if (klines.length < MIN_CANDLES || endIndex < MIN_CANDLES) return null;
  const smallestSwing = smallestSwingWorthUsing(klines, endIndex);
  const significant = pivotsBefore(klines, endIndex, lookback, side).filter((pivot) => {
    const opposite = mostExtremeCandle(klines, Math.max(0, pivot.index - lookback), pivot.index, OPPOSITE_SIDE[side]);
    return opposite !== null && Math.abs(pivot.price - opposite.price) >= smallestSwing;
  });
  return range === 'nearest' ? lastOrMoreExtremePrevious(significant, side) : mostExtremePoint(significant, side);
};

const findFractal = ({ klines, endIndex, lookback, range }: SwingSearch, side: ExtremeSide): SwingPoint | null => {
  const from = firstIndexOf({ endIndex, lookback });
  const line = priceLineOfKlines(klines, side);
  for (const width of FRACTAL_WIDTHS_NARROWEST_FIRST) {
    const indices = localExtremeIndices(line, side, { left: width, right: width }, { from, to: endIndex });
    if (indices.length > 0) {
      const fractals = swingPointsOf(klines, indices, side);
      return range === 'nearest' ? (fractals.at(-1) ?? null) : mostExtremePoint(fractals, side);
    }
  }
  return mostExtremeCandle(klines, from, endIndex, side);
};

const continuationsOf = (points: SwingPoint[], towards: ExtremeSide): SwingPoint[] =>
  points.filter((point, index) => {
    const previous = points[index - 1];
    return previous !== undefined && isBeyond(towards, point.price, previous.price);
  });

const trendOf = (highs: SwingPoint[], lows: SwingPoint[]): ExtremeSide | null => {
  const isHeadingTo = (side: ExtremeSide): boolean =>
    [highs, lows].every((points) => continuationsOf(points, side).length >= MIN_POINTS_FOR_A_TREND);
  if (isHeadingTo('high')) return 'high';
  return isHeadingTo('low') ? 'low' : null;
};

const isConfirmedByStructure = (klines: Kline[], swing: SwingPoint, lookback: number): boolean => {
  const pivots = {
    high: pivotsBefore(klines, swing.index, lookback, 'high'),
    low: pivotsBefore(klines, swing.index, lookback, 'low'),
  };
  const extendsEarlierMove = continuationsOf(pivots[swing.type], swing.type)
    .some((point) => !isBeyond(swing.type, point.price, swing.price));
  return extendsEarlierMove || trendOf(pivots.high, pivots.low) === swing.type;
};

export const findProjectionSwing = (search: SwingSearch, side: ExtremeSide): SwingPoint | null => {
  const swing = findSignificantSwing(search, side);
  return swing && isConfirmedByStructure(search.klines, swing, search.lookback) ? swing : findFractal(search, side);
};
