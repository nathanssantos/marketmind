import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { changeSeries, combineSeries, mapSeries, rmaSeries, withNulls, type NumberSeries } from './series';

const MAX_STRENGTH = 100;

export const gainsOf = (changes: NumberSeries): NumberSeries => mapSeries(changes, (change) => Math.max(change, 0));
export const lossesOf = (changes: NumberSeries): NumberSeries => mapSeries(changes, (change) => Math.max(-change, 0));

export const strengthSeries = (gains: NumberSeries, losses: NumberSeries): NumberSeries =>
  combineSeries(gains, losses, (gain, loss) => {
    if (loss === 0) return MAX_STRENGTH;
    return gain === 0 ? 0 : MAX_STRENGTH - MAX_STRENGTH / (1 + gain / loss);
  });

export const rsiSeries = (closes: NumberSeries, period: number): NumberSeries => {
  const changes = changeSeries(closes);
  return strengthSeries(rmaSeries(gainsOf(changes), period), rmaSeries(lossesOf(changes), period));
};

export interface RSIResult {
  values: (number | null)[];
}

export const calculateRSI = (klines: Kline[], period = 2): RSIResult => ({
  values: withNulls(rsiSeries(klines.map(getKlineClose), period)),
});
