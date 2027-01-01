import type { ScreenerFilterCondition, ScreenerOperator } from '@marketmind/types';
import { SCREENER } from '../../constants/screener';
import { indicatorValueKey } from './indicator-value-key';

type IndicatorValues = Partial<Record<string, number | null>>;

export interface FilterEvalResult {
  passed: boolean;
  actualValue: number | null;
}

export interface FiltersEvalResult {
  passed: boolean;
  matchedCount: number;
  totalCount: number;
}

interface Comparison {
  value: number;
  threshold: number | null;
  upperThreshold: number | null;
  previous: number | null;
  previousThreshold: number | null;
}

const COMPARISONS: Record<ScreenerOperator, (comparison: Comparison) => boolean> = {
  ABOVE: ({ value, threshold }) => threshold !== null && value > threshold,
  BELOW: ({ value, threshold }) => threshold !== null && value < threshold,
  BETWEEN: ({ value, threshold, upperThreshold }) =>
    threshold !== null && upperThreshold !== null && value >= threshold && value <= upperThreshold,
  CROSSES_ABOVE: ({ value, threshold, previous, previousThreshold }) =>
    threshold !== null && previous !== null && previousThreshold !== null && value > threshold && previous <= previousThreshold,
  CROSSES_BELOW: ({ value, threshold, previous, previousThreshold }) =>
    threshold !== null && previous !== null && previousThreshold !== null && value < threshold && previous >= previousThreshold,
  INCREASING: ({ value, previous }) => previous !== null && value > previous,
  DECREASING: ({ value, previous }) => previous !== null && value < previous,
};

const CROSS_OPERATORS = new Set<ScreenerOperator>(['CROSSES_ABOVE', 'CROSSES_BELOW']);
const PREVIOUS_VALUE_OPERATORS = new Set<ScreenerOperator>([...CROSS_OPERATORS, 'INCREASING', 'DECREASING']);

const thresholdOf = (
  { operator, compareIndicator, compareIndicatorParams, value }: ScreenerFilterCondition,
  indicatorValues: IndicatorValues,
): number | null => {
  if (compareIndicator && operator !== 'BETWEEN') return indicatorValues[indicatorValueKey(compareIndicator, compareIndicatorParams)] ?? null;
  return value ?? null;
};

export const evaluateFilter = (
  condition: ScreenerFilterCondition,
  indicatorValues: IndicatorValues,
  previousValues: IndicatorValues = {},
): FilterEvalResult => {
  const valueKey = indicatorValueKey(condition.indicator, condition.indicatorParams);
  const value = indicatorValues[valueKey] ?? null;
  if (value === null) return { passed: false, actualValue: null };

  const passed = COMPARISONS[condition.operator]({
    value,
    threshold: thresholdOf(condition, indicatorValues),
    upperThreshold: condition.valueMax ?? null,
    previous: previousValues[valueKey] ?? null,
    previousThreshold: thresholdOf(condition, previousValues),
  });
  return { passed, actualValue: value };
};

const alternativesOf = (conditions: ScreenerFilterCondition[]): ScreenerFilterCondition[][] => {
  const grouped = new Map<string, ScreenerFilterCondition[]>();
  for (const condition of conditions) {
    const { logicGroup } = condition;
    if (logicGroup) grouped.set(logicGroup, [...(grouped.get(logicGroup) ?? []), condition]);
  }
  return [...conditions.filter(({ logicGroup }) => !logicGroup).map((condition) => [condition]), ...grouped.values()];
};

export const evaluateFilters = (
  conditions: ScreenerFilterCondition[],
  indicatorValues: IndicatorValues,
  previousValues?: IndicatorValues,
): FiltersEvalResult => {
  const totalCount = conditions.length;
  let matchedCount = 0;
  for (const alternatives of alternativesOf(conditions)) {
    const anyPassed = alternatives.some((condition) => evaluateFilter(condition, indicatorValues, previousValues).passed);
    if (!anyPassed) return { passed: false, matchedCount, totalCount };
    matchedCount += alternatives.length;
  }
  return { passed: true, matchedCount, totalCount };
};

export const comparesWithPreviousValue = ({ operator }: ScreenerFilterCondition): boolean => PREVIOUS_VALUE_OPERATORS.has(operator);

export const needsPreviousValues = (conditions: ScreenerFilterCondition[]): boolean => conditions.some(comparesWithPreviousValue);

export const getLookbackBars = (conditions: ScreenerFilterCondition[]): number => {
  if (!needsPreviousValues(conditions)) return 0;
  return conditions.some(({ operator }) => CROSS_OPERATORS.has(operator))
    ? SCREENER.LOOKBACK_BARS_FOR_CROSS
    : SCREENER.LOOKBACK_BARS_FOR_TREND;
};
