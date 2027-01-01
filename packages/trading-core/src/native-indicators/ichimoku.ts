import type { Kline } from '@marketmind/types';
import { readCandleColumns } from './candleColumns';
import { combineSeries, displacedSeries, highestSeries, lowestSeries, withNulls, type NumberSeries } from './series';

export interface IchimokuResult {
  tenkan: (number | null)[];
  kijun: (number | null)[];
  senkouA: (number | null)[];
  senkouB: (number | null)[];
  chikou: (number | null)[];
}

const midpoint = (top: number, bottom: number): number => (top + bottom) / 2;

export const calculateIchimoku = (
  klines: Kline[],
  tenkanPeriod = 9,
  kijunPeriod = 26,
  senkouBPeriod = 52,
  displacement = 26,
): IchimokuResult => {
  const { high, low, close } = readCandleColumns(klines);
  const equilibrium = (period: number): NumberSeries =>
    combineSeries(highestSeries(high, period), lowestSeries(low, period), midpoint);

  const tenkan = equilibrium(tenkanPeriod);
  const kijun = equilibrium(kijunPeriod);

  return {
    tenkan: withNulls(tenkan),
    kijun: withNulls(kijun),
    senkouA: withNulls(displacedSeries(combineSeries(tenkan, kijun, midpoint), displacement)),
    senkouB: withNulls(displacedSeries(equilibrium(senkouBPeriod), displacement)),
    chikou: withNulls(displacedSeries(close, -displacement)),
  };
};
