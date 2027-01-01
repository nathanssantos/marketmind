import type { BaseFilterResult, Kline, PositionSide, StochasticFilterResult } from '@marketmind/types';
import { judgeStochastic, STOCHASTIC_FILTER, type StochasticReading } from './stochastic-reading';

export type { StochasticFilterResult };

const { OVERSOLD_THRESHOLD, OVERBOUGHT_THRESHOLD } = STOCHASTIC_FILTER;

const RULES: Record<PositionSide, (reading: StochasticReading) => BaseFilterResult> = {
  LONG: ({ currentK, shownK }) => (currentK < OVERSOLD_THRESHOLD
    ? { isAllowed: true, reason: `LONG allowed: ${shownK} is oversold (< ${OVERSOLD_THRESHOLD})` }
    : { isAllowed: false, reason: `LONG blocked: ${shownK} is not oversold (≥ ${OVERSOLD_THRESHOLD})` }),
  SHORT: ({ currentK, shownK }) => (currentK > OVERBOUGHT_THRESHOLD
    ? { isAllowed: true, reason: `SHORT allowed: ${shownK} is overbought (> ${OVERBOUGHT_THRESHOLD})` }
    : { isAllowed: false, reason: `SHORT blocked: ${shownK} is not overbought (≤ ${OVERBOUGHT_THRESHOLD})` }),
};

export const checkStochasticCondition = (klines: Kline[], direction: PositionSide): Promise<StochasticFilterResult> =>
  judgeStochastic(klines, 'Slow Stochastic', RULES[direction]);
