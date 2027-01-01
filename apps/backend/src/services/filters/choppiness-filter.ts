import type { ChoppinessFilterResult, Kline } from '@marketmind/types';
import { latestIndicators, latestValueOf } from '../pine/latest-indicators';

export const CHOPPINESS_FILTER = {
  DEFAULT_PERIOD: 14,
  HIGH_THRESHOLD: 61.8,
  LOW_THRESHOLD: 38.2,
} as const;

export type { ChoppinessFilterResult };

const latestChoppinessOf = async (klines: Kline[], period: number): Promise<number | null> => {
  const [trueRanges, highestValues, lowestValues] = await Promise.all([
    latestIndicators.compute('atr', klines, { period: 1 }, { latest: period }),
    latestIndicators.compute('highest', klines, { period }),
    latestIndicators.compute('lowest', klines, { period }),
  ]);
  const known = trueRanges.slice(-period).filter((trueRange): trueRange is number => trueRange !== null && !isNaN(trueRange));
  const highest = latestValueOf(highestValues);
  const lowest = latestValueOf(lowestValues);
  if (highest === null || lowest === null || highest === lowest || known.length < period) return null;

  const pathLength = known.reduce((sum, trueRange) => sum + trueRange, 0);
  const choppiness = 100 * Math.log10(pathLength / (highest - lowest)) / Math.log10(period);
  return isNaN(choppiness) ? null : choppiness;
};

const withoutData = (missing: string): ChoppinessFilterResult => ({
  isAllowed: false,
  choppinessValue: null,
  isChoppy: false,
  isTrending: false,
  reason: `No data: ${missing}`,
});

export const checkChoppinessCondition = async (
  klines: Kline[],
  thresholdHigh: number = CHOPPINESS_FILTER.HIGH_THRESHOLD,
  thresholdLow: number = CHOPPINESS_FILTER.LOW_THRESHOLD,
  period: number = CHOPPINESS_FILTER.DEFAULT_PERIOD,
): Promise<ChoppinessFilterResult> => {
  if (klines.length < period) return withoutData(`insufficient klines (${klines.length} < ${period})`);

  const choppinessValue = klines.length === 0 ? null : await latestChoppinessOf(klines, period);
  if (choppinessValue === null) return withoutData('Choppiness calculation returned invalid value');

  const isChoppy = choppinessValue > thresholdHigh;
  const isTrending = choppinessValue < thresholdLow;
  const shown = `CHOP=${choppinessValue.toFixed(2)}`;
  const reasonOf = (): string => {
    if (isChoppy) return `Trade blocked: ${shown} > ${thresholdHigh} (market is choppy/sideways)`;
    return isTrending
      ? `Trade allowed: ${shown} < ${thresholdLow} (market is trending)`
      : `Trade allowed: ${shown} (market conditions acceptable)`;
  };

  return { isAllowed: !isChoppy, choppinessValue, isChoppy, isTrending, reason: reasonOf() };
};
