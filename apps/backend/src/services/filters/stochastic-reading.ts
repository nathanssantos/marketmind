import type { BaseFilterResult, Kline, StochasticFilterResult } from '@marketmind/types';
import { latestIndicators, latestValueOf, STOCHASTIC_HISTORY } from '../pine/latest-indicators';

export const STOCHASTIC_FILTER = {
  K_PERIOD: 14,
  K_SMOOTHING: 3,
  D_PERIOD: 3,
  OVERSOLD_THRESHOLD: 20,
  OVERBOUGHT_THRESHOLD: 80,
} as const;

const { K_PERIOD, K_SMOOTHING, D_PERIOD, OVERSOLD_THRESHOLD, OVERBOUGHT_THRESHOLD } = STOCHASTIC_FILTER;

const MIN_KLINES_REQUIRED = K_PERIOD + K_SMOOTHING + D_PERIOD;

const withoutData = (missing: string): StochasticFilterResult => ({
  isAllowed: false,
  currentK: null,
  currentD: null,
  isOversold: false,
  isOverbought: false,
  reason: `No data: ${missing}`,
});

export interface StochasticReading {
  currentK: number;
  kValues: (number | null)[];
  shownK: string;
}

export const judgeStochastic = async (
  klines: Kline[],
  indicatorName: string,
  judge: (reading: StochasticReading) => BaseFilterResult,
): Promise<StochasticFilterResult> => {
  if (klines.length < MIN_KLINES_REQUIRED) {
    return withoutData(`insufficient klines for ${indicatorName} calculation (${klines.length} < ${MIN_KLINES_REQUIRED})`);
  }

  const { k: kValues = [], d: dValues = [] } = await latestIndicators.computeMulti(
    'stoch', klines, { period: K_PERIOD, smoothK: K_SMOOTHING }, { latest: STOCHASTIC_HISTORY },
  );
  const currentK = latestValueOf(kValues);
  if (currentK === null) return withoutData(`${indicatorName} calculation returned null`);

  return {
    ...judge({ currentK, kValues, shownK: `Slow Stoch K (${currentK.toFixed(2)})` }),
    currentK,
    currentD: latestValueOf(dValues),
    isOversold: currentK < OVERSOLD_THRESHOLD,
    isOverbought: currentK > OVERBOUGHT_THRESHOLD,
  };
};
