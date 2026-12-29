import { PineIndicatorService } from '../../services/pine/PineIndicatorService';
import type { BollingerSqueezeFilterResult, Kline } from '@marketmind/types';

const pineService = new PineIndicatorService();

const DEFAULT_BB_PERIOD = 20;
const DEFAULT_BB_STD_DEV = 2;
const DEFAULT_SQUEEZE_THRESHOLD = 0.1;
const WIDTH_LOOKBACK = 100;

export const BOLLINGER_SQUEEZE_FILTER = {
  DEFAULT_PERIOD: DEFAULT_BB_PERIOD,
  DEFAULT_STD_DEV: DEFAULT_BB_STD_DEV,
  DEFAULT_THRESHOLD: DEFAULT_SQUEEZE_THRESHOLD,
  WIDTH_LOOKBACK,
} as const;

export type { BollingerSqueezeFilterResult };

const asPercent = (share: number): string => `${(share * 100).toFixed(2)}%`;

const bandWidthsOf = (bands: Record<string, (number | null)[]>): number[] => {
  const { upper = [], middle = [], lower = [] } = bands;
  return upper.slice(-WIDTH_LOOKBACK).flatMap((upperValue, index) => {
    const position = Math.max(0, upper.length - WIDTH_LOOKBACK) + index;
    const middleValue = middle[position] ?? null;
    const lowerValue = lower[position] ?? null;
    if (upperValue === null || middleValue === null || lowerValue === null || middleValue === 0) return [];
    return [(upperValue - lowerValue) / middleValue];
  });
};

export const checkBollingerSqueezeCondition = async (
  klines: Kline[],
  threshold: number = DEFAULT_SQUEEZE_THRESHOLD,
  period: number = DEFAULT_BB_PERIOD,
  stdDev: number = DEFAULT_BB_STD_DEV,
): Promise<BollingerSqueezeFilterResult> => {
  const klinesNeeded = period - 1 + WIDTH_LOOKBACK;
  if (klines.length < klinesNeeded) {
    return {
      isAllowed: true,
      bbWidth: null,
      isSqueezing: false,
      reason: `Insufficient klines (${klines.length} < ${klinesNeeded}) - allowing trade (soft pass)`,
    };
  }

  const widths = bandWidthsOf(await pineService.computeMulti('bb', klines, { period, stdDev }));
  const bbWidth = widths[widths.length - 1];

  if (bbWidth === undefined || widths.length < WIDTH_LOOKBACK) {
    return {
      isAllowed: true,
      bbWidth: null,
      isSqueezing: false,
      reason: 'Bollinger Bands calculation returned null - allowing trade (soft pass)',
    };
  }

  const narrowerShare = widths.filter((width) => width < bbWidth).length / widths.length;
  const isSqueezing = narrowerShare < threshold;
  const standing = `BB width ${asPercent(bbWidth)} is wider than ${asPercent(narrowerShare)} of its last ${WIDTH_LOOKBACK}`;

  return {
    isAllowed: !isSqueezing,
    bbWidth,
    isSqueezing,
    reason: isSqueezing
      ? `Trade blocked: ${standing}, needs ${asPercent(threshold)} (market contracted)`
      : `Trade allowed: ${standing}, needs ${asPercent(threshold)}`,
  };
};
