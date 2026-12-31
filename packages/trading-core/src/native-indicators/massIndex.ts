import type { Kline } from '@marketmind/types';
import { candleRangeSeries, readCandleColumns } from './candleColumns';
import { combineSeries, emaFromFirstValueSeries, windowSumSeries, withNulls } from './series';

const DEFAULT_MASS_PERIOD = 25;
const DEFAULT_EMA_PERIOD = 9;

export interface MassIndexResult {
  values: (number | null)[];
}

export const calculateMassIndex = (
  klines: Kline[],
  massPeriod: number = DEFAULT_MASS_PERIOD,
  emaPeriod: number = DEFAULT_EMA_PERIOD,
): MassIndexResult => {
  if (massPeriod <= 0 || emaPeriod <= 0) return { values: [] };

  const average = emaFromFirstValueSeries(candleRangeSeries(readCandleColumns(klines)), emaPeriod);
  const expansion = combineSeries(average, emaFromFirstValueSeries(average, emaPeriod), (once, twice) => (twice === 0 ? 0 : once / twice));
  const warmUp = massPeriod + emaPeriod - 1;

  return { values: withNulls(windowSumSeries(expansion, massPeriod)).map((value, index) => (index < warmUp ? null : value)) };
};
