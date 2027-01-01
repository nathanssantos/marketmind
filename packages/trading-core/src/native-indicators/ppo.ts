import type { Kline } from '@marketmind/types';
import { getKlineClose } from '@marketmind/types';
import { combineSeries, emaSeries, withNulls } from './series';

const DEFAULT_FAST_PERIOD = 12;
const DEFAULT_SLOW_PERIOD = 26;
const DEFAULT_SIGNAL_PERIOD = 9;

export interface PPOResult {
  ppo: (number | null)[];
  signal: (number | null)[];
  histogram: (number | null)[];
}

export const calculatePPO = (
  klines: Kline[],
  fastPeriod: number = DEFAULT_FAST_PERIOD,
  slowPeriod: number = DEFAULT_SLOW_PERIOD,
  signalPeriod: number = DEFAULT_SIGNAL_PERIOD,
): PPOResult => {
  if (fastPeriod <= 0 || signalPeriod <= 0 || fastPeriod >= slowPeriod) return { ppo: [], signal: [], histogram: [] };

  const closes = klines.map(getKlineClose);
  const line = combineSeries(emaSeries(closes, fastPeriod), emaSeries(closes, slowPeriod), (fast, slow) =>
    slow === 0 ? NaN : ((fast - slow) / slow) * 100);
  const signal = emaSeries(line, signalPeriod);

  return {
    ppo: withNulls(line),
    signal: withNulls(signal),
    histogram: withNulls(combineSeries(line, signal, (value, average) => value - average)),
  };
};
