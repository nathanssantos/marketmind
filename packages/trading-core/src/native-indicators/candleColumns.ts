import type { Kline } from '@marketmind/types';
import { getKlineClose, getKlineHigh, getKlineLow, getKlineVolume } from '@marketmind/types';
import { combineSeries, mapSeries, valueAt, type NumberSeries } from './series';

const PRICES_IN_A_TYPICAL_PRICE = 3;

export interface CandleColumns {
  openTime: NumberSeries;
  high: NumberSeries;
  low: NumberSeries;
  close: NumberSeries;
  volume: NumberSeries;
}

const columnsByKlines = new WeakMap<Kline[], CandleColumns>();

export const readCandleColumns = (klines: Kline[]): CandleColumns => ({
  openTime: klines.map((kline) => kline.openTime),
  high: klines.map(getKlineHigh),
  low: klines.map(getKlineLow),
  close: klines.map(getKlineClose),
  volume: klines.map(getKlineVolume),
});

export const candleColumnsOf = (klines: Kline[]): CandleColumns => {
  const known = columnsByKlines.get(klines);
  if (known?.close.length === klines.length) return known;
  const columns = readCandleColumns(klines);
  columnsByKlines.set(klines, columns);
  return columns;
};

export const typicalPriceSeries = ({ high, low, close }: CandleColumns): NumberSeries =>
  mapSeries(close, (value, index) => (valueAt(high, index) + valueAt(low, index) + value) / PRICES_IN_A_TYPICAL_PRICE);

export const medianPriceSeries = ({ high, low }: CandleColumns): NumberSeries =>
  combineSeries(high, low, (top, bottom) => (top + bottom) / 2);

export const candleRangeSeries = ({ high, low }: CandleColumns): NumberSeries =>
  combineSeries(high, low, (top, bottom) => top - bottom);

export const trueRangeSeries = (columns: CandleColumns): NumberSeries =>
  mapSeries(candleRangeSeries(columns), (range, index) => {
    const previousClose = valueAt(columns.close, index - 1);
    return Math.max(range, Math.abs(valueAt(columns.high, index) - previousClose), Math.abs(valueAt(columns.low, index) - previousClose));
  });

export const trueRangeFromFirstCandleSeries = (columns: CandleColumns): NumberSeries =>
  mapSeries(trueRangeSeries(columns), (range, index) => (index === 0 ? valueAt(columns.high, 0) - valueAt(columns.low, 0) : range));

export interface DirectionalMoves {
  up: NumberSeries;
  down: NumberSeries;
}

export const directionalMovesOf = ({ high, low }: CandleColumns): DirectionalMoves => {
  const rises = mapSeries(high, (value, index) => value - valueAt(high, index - 1));
  const falls = mapSeries(low, (value, index) => valueAt(low, index - 1) - value);
  const dominant = (own: number, other: number): number => {
    if (Number.isNaN(own)) return NaN;
    return own > other && own > 0 ? own : 0;
  };
  return { up: combineSeries(rises, falls, dominant), down: combineSeries(falls, rises, dominant) };
};
