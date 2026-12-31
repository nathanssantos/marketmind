import type { BaseFilterResult, Kline, PositionSide, StochasticFilterResult } from '@marketmind/types';
import { judgeStochastic, STOCHASTIC_FILTER, type StochasticReading } from './stochastic-reading';

const { OVERSOLD_THRESHOLD, OVERBOUGHT_THRESHOLD } = STOCHASTIC_FILTER;
const MIDPOINT_THRESHOLD = 50;

interface RecoveryRule {
  hasCrossedMidpoint: (k: number) => boolean;
  isExtreme: (k: number) => boolean;
  crossed: string;
  recovering: string;
  missedExtreme: string;
}

const RULES: Record<PositionSide, RecoveryRule> = {
  LONG: {
    hasCrossedMidpoint: (k) => k >= MIDPOINT_THRESHOLD,
    isExtreme: (k) => k < OVERSOLD_THRESHOLD,
    crossed: `already crossed midpoint (≥ ${MIDPOINT_THRESHOLD})`,
    recovering: `recovering from oversold, below midpoint (${MIDPOINT_THRESHOLD})`,
    missedExtreme: `did not go below ${OVERSOLD_THRESHOLD} since it was above the midpoint`,
  },
  SHORT: {
    hasCrossedMidpoint: (k) => k <= MIDPOINT_THRESHOLD,
    isExtreme: (k) => k > OVERBOUGHT_THRESHOLD,
    crossed: `already crossed midpoint (≤ ${MIDPOINT_THRESHOLD})`,
    recovering: `recovering from overbought, above midpoint (${MIDPOINT_THRESHOLD})`,
    missedExtreme: `did not go above ${OVERBOUGHT_THRESHOLD} since it was below the midpoint`,
  },
};

const reachedExtremeSinceMidpoint = (kValues: (number | null)[], { hasCrossedMidpoint, isExtreme }: RecoveryRule): boolean => {
  for (let index = kValues.length - 1; index >= 0; index -= 1) {
    const k = kValues[index] ?? null;
    if (k === null) continue;
    if (isExtreme(k)) return true;
    if (hasCrossedMidpoint(k)) return false;
  }
  return false;
};

const judgeRecovery = (direction: PositionSide) => ({ currentK, kValues, shownK }: StochasticReading): BaseFilterResult => {
  const rule = RULES[direction];
  if (rule.hasCrossedMidpoint(currentK)) return { isAllowed: false, reason: `${direction} blocked: ${shownK} ${rule.crossed}` };
  return reachedExtremeSinceMidpoint(kValues, rule)
    ? { isAllowed: true, reason: `${direction} allowed: ${shownK} ${rule.recovering}` }
    : { isAllowed: false, reason: `${direction} blocked: ${shownK} ${rule.missedExtreme}` };
};

export const checkStochasticRecoveryCondition = (klines: Kline[], direction: PositionSide): Promise<StochasticFilterResult> =>
  judgeStochastic(klines, 'Stochastic Recovery', judgeRecovery(direction));
