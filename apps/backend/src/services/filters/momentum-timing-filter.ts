import type { Kline, MomentumTimingResult, PositionSide } from '@marketmind/types';
import { latestIndicators, latestValueOf } from '../pine/latest-indicators';
import { getStrategyMomentumType } from './strategy-filter-types';

export type { MomentumTimingResult };

export const MOMENTUM_TIMING_FILTER = {
  RSI_PERIOD: 14,
  MFI_PERIOD: 14,
  RSI_LONG_MIN: 40,
  RSI_SHORT_MAX: 60,
  RSI_PULLBACK_LONG_MIN: 30,
  RSI_PULLBACK_SHORT_MAX: 70,
  MFI_LONG_MIN: 30,
  MFI_SHORT_MAX: 70,
  MIN_KLINES_REQUIRED: 20,
} as const;

const RSI_MOMENTUM_CHANGE = 0.5;

interface SideRules {
  rsiLimit: number;
  pullbackRsiLimit: number;
  mfiLimit: number;
  opposingMomentum: MomentumTimingResult['rsiMomentum'];
  isBeyond: (value: number, limit: number) => boolean;
  beyond: string;
  notBeyond: string;
  confirmation: string;
  refusal: string;
}

const RULES: Record<PositionSide, SideRules> = {
  LONG: {
    rsiLimit: MOMENTUM_TIMING_FILTER.RSI_LONG_MIN,
    pullbackRsiLimit: MOMENTUM_TIMING_FILTER.RSI_PULLBACK_LONG_MIN,
    mfiLimit: MOMENTUM_TIMING_FILTER.MFI_LONG_MIN,
    opposingMomentum: 'FALLING',
    isBeyond: (value, limit) => value > limit,
    beyond: '>',
    notBeyond: '≤',
    confirmation: 'confirms buying pressure',
    refusal: 'weak buying pressure',
  },
  SHORT: {
    rsiLimit: MOMENTUM_TIMING_FILTER.RSI_SHORT_MAX,
    pullbackRsiLimit: MOMENTUM_TIMING_FILTER.RSI_PULLBACK_SHORT_MAX,
    mfiLimit: MOMENTUM_TIMING_FILTER.MFI_SHORT_MAX,
    opposingMomentum: 'RISING',
    isBeyond: (value, limit) => value < limit,
    beyond: '<',
    notBeyond: '≥',
    confirmation: 'confirms selling pressure',
    refusal: 'strong buying pressure',
  },
};

const rsiMomentumOf = (rsi: number, previousRsi: number | null): MomentumTimingResult['rsiMomentum'] => {
  if (previousRsi === null) return 'NEUTRAL';
  if (rsi > previousRsi + RSI_MOMENTUM_CHANGE) return 'RISING';
  return rsi < previousRsi - RSI_MOMENTUM_CHANGE ? 'FALLING' : 'NEUTRAL';
};

const withoutData = (missing: string, rsiValue: number | null = null, mfiValue: number | null = null): MomentumTimingResult => ({
  isAllowed: false,
  rsiValue,
  rsiPrevValue: null,
  rsiMomentum: 'NEUTRAL',
  mfiValue,
  mfiConfirmation: false,
  reason: `No data: ${missing}`,
});

export const checkMomentumTiming = async (
  klines: Kline[],
  direction: PositionSide,
  setupType?: string,
): Promise<MomentumTimingResult> => {
  const { RSI_PERIOD, MFI_PERIOD, MIN_KLINES_REQUIRED } = MOMENTUM_TIMING_FILTER;
  if (klines.length < MIN_KLINES_REQUIRED) {
    return withoutData(`insufficient klines for Momentum Timing calculation (${klines.length} < ${MIN_KLINES_REQUIRED})`);
  }

  const [rsiValues, mfiValues] = await Promise.all([
    latestIndicators.compute('rsi', klines, { period: RSI_PERIOD }),
    latestIndicators.compute('mfi', klines, { period: MFI_PERIOD }),
  ]);
  const rsiValue = latestValueOf(rsiValues);
  const mfiValue = latestValueOf(mfiValues);
  if (rsiValue === null || mfiValue === null) return withoutData('RSI or MFI calculation returned null', rsiValue, mfiValue);

  const rules = RULES[direction];
  const isPullback = setupType ? getStrategyMomentumType(setupType) === 'PULLBACK' : false;
  const rsiLimit = isPullback ? rules.pullbackRsiLimit : rules.rsiLimit;
  const rsiPrevValue = rsiValues[rsiValues.length - 2] ?? null;
  const rsiMomentum = rsiMomentumOf(rsiValue, rsiPrevValue);

  const isRsiBeyond = rules.isBeyond(rsiValue, rsiLimit);
  const isMomentumOpposed = !isPullback && rsiMomentum === rules.opposingMomentum;
  const mfiConfirmation = rules.isBeyond(mfiValue, rules.mfiLimit);
  const isAllowed = isRsiBeyond && !isMomentumOpposed && mfiConfirmation;

  const shownRsi = `RSI (${rsiValue.toFixed(2)})`;
  const shownMfi = `MFI (${mfiValue.toFixed(2)})`;
  const reasonOf = (): string => {
    if (isAllowed) {
      const rsi = isPullback
        ? `${direction} allowed (pullback): ${shownRsi} ${rules.beyond} ${rsiLimit}`
        : `${direction} allowed: ${shownRsi} ${rules.beyond} ${rsiLimit} with ${rsiMomentum} momentum`;
      return `${rsi}, ${shownMfi} ${rules.beyond} ${rules.mfiLimit} ${rules.confirmation}`;
    }
    const issues = [
      ...(isRsiBeyond ? [] : [`${shownRsi} ${rules.notBeyond} ${rsiLimit}`]),
      ...(isMomentumOpposed ? [`RSI momentum is ${rsiMomentum}`] : []),
      ...(mfiConfirmation ? [] : [`${shownMfi} ${rules.notBeyond} ${rules.mfiLimit} (${rules.refusal})`]),
    ];
    return `${direction} blocked: ${issues.join(', ')}`;
  };

  return { isAllowed, rsiValue, rsiPrevValue, rsiMomentum, mfiValue, mfiConfirmation, reason: reasonOf() };
};
