import type { Kline, PositionSide, SupertrendFilterResult, SupertrendTrend } from '@marketmind/types';
import { latestIndicators, latestValueOf } from '../pine/latest-indicators';

const DEFAULT_PERIOD = 10;
const DEFAULT_MULTIPLIER = 3;

export type { SupertrendFilterResult };

const ALIGNED_TREND: Record<PositionSide, SupertrendTrend> = { LONG: 'up', SHORT: 'down' };

export const checkSupertrendCondition = async (
  klines: Kline[],
  direction: PositionSide,
  period: number = DEFAULT_PERIOD,
  multiplier: number = DEFAULT_MULTIPLIER,
): Promise<SupertrendFilterResult> => {
  if (klines.length < period) {
    return { isAllowed: false, trend: null, value: null, reason: `No data: insufficient klines (${klines.length} < ${period})` };
  }

  const supertrend = await latestIndicators.computeMulti('supertrend', klines, { period, multiplier });
  const trendSign = latestValueOf(supertrend['direction']);
  const value = latestValueOf(supertrend['value']);
  if (trendSign === null) return { isAllowed: false, trend: null, value, reason: 'No data: SuperTrend trend not yet determined' };

  const trend: SupertrendTrend = trendSign < 0 ? 'up' : 'down';
  const isAllowed = trend === ALIGNED_TREND[direction];
  return {
    isAllowed,
    trend,
    value,
    reason: `${direction} ${isAllowed ? 'allowed' : 'blocked'}: SuperTrend=${trend} at ${value?.toFixed(2) ?? 'N/A'} - ${trend === 'up' ? 'bullish' : 'bearish'} trend active`,
  };
};
