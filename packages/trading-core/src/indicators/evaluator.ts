import type { ConditionEvaluationResult, ConditionOp, ConditionThreshold } from './types';

const OVERSOLD_SHARE_OF_THE_RANGE = 0.2;
const OVERBOUGHT_SHARE_OF_THE_RANGE = 0.8;

type Series = readonly (number | null)[];

interface ValueRange {
  min: number;
  max: number;
}

interface EvaluateInput {
  series: Series;
  op: ConditionOp;
  threshold?: ConditionThreshold;
  valueRange?: ValueRange;
  compareSeries?: Series;
  closeSeries?: Series;
}

interface LatestValues {
  latest: number;
  previous: number | null;
}

type Condition = (values: LatestValues, input: EvaluateInput) => boolean;

const latestValuesOf = (series: Series = []): LatestValues | null => {
  const isDefined = (value: number | null): boolean => value !== null && Number.isFinite(value);
  const latestIndex = series.findLastIndex(isDefined);
  const latest = series[latestIndex];
  if (latest === undefined || latest === null) return null;
  const previousIndex = series.slice(0, latestIndex).findLastIndex(isDefined);
  return { latest, previous: series[previousIndex] ?? null };
};

const againstThreshold = (compare: (value: number, threshold: number) => boolean): Condition =>
  ({ latest }, { threshold }) => typeof threshold === 'number' && compare(latest, threshold);

const againstBand = (compare: (value: number, low: number, high: number) => boolean): Condition =>
  ({ latest }, { threshold }) => Array.isArray(threshold) && compare(latest, ...threshold);

const againstRange = (share: number, compare: (value: number, bound: number) => boolean): Condition =>
  ({ latest }, { threshold, valueRange }) => {
    if (typeof threshold === 'number') return compare(latest, threshold);
    return valueRange !== undefined && compare(latest, valueRange.min + (valueRange.max - valueRange.min) * share);
  };

const againstPrevious = (compare: (value: number, previous: number) => boolean): Condition =>
  ({ latest, previous }) => previous !== null && compare(latest, previous);

const crossing = (hasCrossed: (before: { value: number; reference: number }, now: { value: number; reference: number }) => boolean): Condition =>
  ({ latest, previous }, { threshold, compareSeries }) => {
    const compared = latestValuesOf(compareSeries);
    const reference = typeof threshold === 'number' ? threshold : compared?.latest;
    if (reference === undefined || previous === null) return false;
    return hasCrossed({ value: previous, reference: compared?.previous ?? reference }, { value: latest, reference });
  };

const closeAgainstValue = (compare: (close: number, value: number) => boolean): Condition =>
  ({ latest }, { closeSeries }) => {
    const close = latestValuesOf(closeSeries);
    return close !== null && compare(close.latest, latest);
  };

const CONDITIONS: Record<ConditionOp, Condition> = {
  gt: againstThreshold((value, threshold) => value > threshold),
  lt: againstThreshold((value, threshold) => value < threshold),
  between: againstBand((value, low, high) => value >= low && value <= high),
  outside: againstBand((value, low, high) => value < low || value > high),
  crossAbove: crossing((before, now) => before.value <= before.reference && now.value > now.reference),
  crossBelow: crossing((before, now) => before.value >= before.reference && now.value < now.reference),
  oversold: againstRange(OVERSOLD_SHARE_OF_THE_RANGE, (value, bound) => value <= bound),
  overbought: againstRange(OVERBOUGHT_SHARE_OF_THE_RANGE, (value, bound) => value >= bound),
  rising: againstPrevious((value, previous) => value > previous),
  falling: againstPrevious((value, previous) => value < previous),
  priceAbove: closeAgainstValue((close, value) => close > value),
  priceBelow: closeAgainstValue((close, value) => close < value),
};

export const evaluateCondition = (input: EvaluateInput): ConditionEvaluationResult => {
  const values = latestValuesOf(input.series);
  if (!values) return { passed: false, value: null };
  return { passed: CONDITIONS[input.op](values, input), value: values.latest };
};
