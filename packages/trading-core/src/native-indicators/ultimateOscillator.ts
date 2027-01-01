import type { Kline } from '@marketmind/types';
import { readCandleColumns, trueRangeSeries } from './candleColumns';
import { combineSeries, mapSeries, valueAt, windowSumSeries, withNulls, type NumberSeries } from './series';

const DEFAULT_SHORT_PERIOD = 7;
const DEFAULT_MID_PERIOD = 14;
const DEFAULT_LONG_PERIOD = 28;
const SHORT_WEIGHT = 4;
const MID_WEIGHT = 2;
const LONG_WEIGHT = 1;
const TOTAL_WEIGHT = SHORT_WEIGHT + MID_WEIGHT + LONG_WEIGHT;

export interface UltimateOscillatorResult {
  values: (number | null)[];
}

export const calculateUltimateOscillator = (
  klines: Kline[],
  shortPeriod: number = DEFAULT_SHORT_PERIOD,
  midPeriod: number = DEFAULT_MID_PERIOD,
  longPeriod: number = DEFAULT_LONG_PERIOD,
): UltimateOscillatorResult => {
  if (shortPeriod <= 0 || midPeriod <= 0 || longPeriod <= 0) return { values: [] };

  const columns = readCandleColumns(klines);
  const ranges = trueRangeSeries(columns);
  const pressure = mapSeries(columns.close, (close, index) => close - Math.min(valueAt(columns.low, index), valueAt(columns.close, index - 1)));
  const averagePressure = (period: number): NumberSeries =>
    combineSeries(windowSumSeries(pressure, period), windowSumSeries(ranges, period), (bought, range) => (range === 0 ? 0 : bought / range));

  const short = averagePressure(shortPeriod);
  const mid = averagePressure(midPeriod);

  return {
    values: withNulls(mapSeries(averagePressure(longPeriod), (long, index) =>
      ((valueAt(short, index) * SHORT_WEIGHT + valueAt(mid, index) * MID_WEIGHT + long * LONG_WEIGHT) / TOTAL_WEIGHT) * 100)),
  };
};
