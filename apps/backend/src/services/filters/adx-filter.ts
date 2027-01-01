import { FILTER_THRESHOLDS, INDICATOR_PERIODS, type FilterResults, type Kline, type PositionSide } from '@marketmind/types';
import { latestIndicators, latestValueOf } from '../pine/latest-indicators';

export type AdxFilterResult = NonNullable<FilterResults['adx']>;

const EXTRA_KLINES = 7;

export const ADX_FILTER = {
  PERIOD: INDICATOR_PERIODS.ADX_DEFAULT,
  TREND_THRESHOLD: FILTER_THRESHOLDS.ADX_TREND,
  MIN_KLINES_REQUIRED: INDICATOR_PERIODS.ADX_DEFAULT * 2 + EXTRA_KLINES,
} as const;

const withoutData = (missing: string): AdxFilterResult => ({
  isAllowed: false,
  adx: null,
  plusDI: null,
  minusDI: null,
  isBullish: false,
  isBearish: false,
  isStrongTrend: false,
  reason: `No data: ${missing}`,
});

export const checkAdxCondition = async (klines: Kline[], direction: PositionSide): Promise<AdxFilterResult> => {
  const { PERIOD, TREND_THRESHOLD, MIN_KLINES_REQUIRED } = ADX_FILTER;
  if (klines.length < MIN_KLINES_REQUIRED) return withoutData('insufficient klines for calculation');

  const dmi = await latestIndicators.computeMulti('dmi', klines, { period: PERIOD });
  const adx = latestValueOf(dmi['adx']);
  const plusDI = latestValueOf(dmi['plusDI']);
  const minusDI = latestValueOf(dmi['minusDI']);
  if (adx === null || plusDI === null || minusDI === null) return withoutData('ADX calculation returned null values');

  const isBullish = plusDI > minusDI;
  const isBearish = minusDI > plusDI;
  const isStrongTrend = adx >= TREND_THRESHOLD;
  const isLong = direction === 'LONG';
  const isAllowed = isStrongTrend && (isLong ? isBullish : isBearish);

  const strength = `ADX (${adx.toFixed(2)})`;
  const plus = `+DI (${plusDI.toFixed(2)})`;
  const minus = `-DI (${minusDI.toFixed(2)})`;
  const [leading, trailing] = isLong ? [plus, minus] : [minus, plus];
  const reasonOf = (): string => {
    if (isAllowed) return `${leading} > ${trailing} with ${strength} >= ${TREND_THRESHOLD}`;
    if (!isStrongTrend) return `${strength} below threshold (${TREND_THRESHOLD}) - weak trend`;
    return `${leading} <= ${trailing} - ${isLong ? 'bearish' : 'bullish'} bias`;
  };

  return { isAllowed, adx, plusDI, minusDI, isBullish, isBearish, isStrongTrend, reason: reasonOf() };
};
