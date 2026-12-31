import type { Kline } from '@marketmind/types';
import { readCandleColumns } from './candleColumns';
import { combineSeries, mapSeries, valueAt, windowSumSeries, withNulls } from './series';

const DEFAULT_CMF_PERIOD = 20;

export interface CMFResult {
  values: (number | null)[];
}

export const calculateCMF = (klines: Kline[], period: number = DEFAULT_CMF_PERIOD): CMFResult => {
  if (period <= 0) return { values: [] };

  const { high, low, close, volume } = readCandleColumns(klines);
  const moneyFlow = mapSeries(close, (value, index) => {
    const top = valueAt(high, index);
    const bottom = valueAt(low, index);
    return top === bottom ? 0 : ((value - bottom - (top - value)) / (top - bottom)) * valueAt(volume, index);
  });

  return {
    values: withNulls(combineSeries(windowSumSeries(moneyFlow, period), windowSumSeries(volume, period), (flow, traded) =>
      traded === 0 ? NaN : flow / traded)),
  };
};
