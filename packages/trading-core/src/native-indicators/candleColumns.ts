import type { Kline } from '@marketmind/types';
import { getKlineClose, getKlineHigh, getKlineLow, getKlineVolume } from '@marketmind/types';
import type { NumberSeries } from './series';

export interface CandleColumns {
  openTime: NumberSeries;
  high: NumberSeries;
  low: NumberSeries;
  close: NumberSeries;
  volume: NumberSeries;
}

const columnsByKlines = new WeakMap<Kline[], CandleColumns>();

export const candleColumnsOf = (klines: Kline[]): CandleColumns => {
  const known = columnsByKlines.get(klines);
  if (known?.close.length === klines.length) return known;
  const columns: CandleColumns = {
    openTime: klines.map((kline) => kline.openTime),
    high: klines.map(getKlineHigh),
    low: klines.map(getKlineLow),
    close: klines.map(getKlineClose),
    volume: klines.map(getKlineVolume),
  };
  columnsByKlines.set(klines, columns);
  return columns;
};
