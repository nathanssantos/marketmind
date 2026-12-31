import { PineIndicatorService } from '../pine/PineIndicatorService';
import type { VolatilityAdjustmentInput, VolatilityAdjustmentResult } from './types';

const DEFAULT_ATR_PERIOD = 14;
const DEFAULT_HIGH_VOLATILITY_THRESHOLD = 3.0;
const DEFAULT_REDUCTION_FACTOR = 0.7;

const unadjusted = (rationale: string, atrPercent: number | null = null): VolatilityAdjustmentResult => ({
  factor: 1.0,
  atrPercent,
  isHighVolatility: false,
  rationale,
});

export const calculateVolatilityAdjustment = async (input: VolatilityAdjustmentInput): Promise<VolatilityAdjustmentResult> => {
  const {
    klines,
    entryPrice,
    klineIndex = klines.length - 1,
    atrPeriod = DEFAULT_ATR_PERIOD,
    highVolatilityThreshold = DEFAULT_HIGH_VOLATILITY_THRESHOLD,
    reductionFactor = DEFAULT_REDUCTION_FACTOR,
  } = input;

  const klineCount = klineIndex + 1;
  if (klineCount < atrPeriod) return unadjusted(`Insufficient klines for ATR (${klineCount} < ${atrPeriod})`);

  const recentKlines = klines.slice(Math.max(0, klineCount - atrPeriod), klineCount);
  if (recentKlines.length < atrPeriod) {
    return unadjusted(`Insufficient klines for ATR after slicing (${recentKlines.length} < ${atrPeriod})`);
  }

  const atrValues = await new PineIndicatorService().compute('atr', recentKlines, { period: atrPeriod });
  if (atrValues.length === 0) return unadjusted('ATR calculation returned empty array');

  const currentATR = atrValues.at(-1) ?? null;
  if (currentATR === null) return unadjusted('Current ATR is null');

  const atrPercent = (currentATR / entryPrice) * 100;
  if (atrPercent > highVolatilityThreshold) {
    const reductionPercent = ((1 - reductionFactor) * 100).toFixed(0);
    return {
      factor: reductionFactor,
      atrPercent,
      isHighVolatility: true,
      rationale: `High volatility: ATR=${atrPercent.toFixed(2)}% > ${highVolatilityThreshold}% threshold, reducing position by ${reductionPercent}%`,
    };
  }

  return unadjusted(`Normal volatility: ATR=${atrPercent.toFixed(2)}% <= ${highVolatilityThreshold}%`, atrPercent);
};

export const VOLATILITY_DEFAULTS = {
  ATR_PERIOD: DEFAULT_ATR_PERIOD,
  HIGH_VOLATILITY_THRESHOLD: DEFAULT_HIGH_VOLATILITY_THRESHOLD,
  REDUCTION_FACTOR: DEFAULT_REDUCTION_FACTOR,
} as const;
