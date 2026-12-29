import { PineIndicatorService } from '../../services/pine/PineIndicatorService';
import type { Kline, PositionSide, StochasticFilterResult } from '@marketmind/types';
import { STOCHASTIC_FILTER } from './stochastic-filter';

const pineService = new PineIndicatorService();

export const STOCHASTIC_RECOVERY = {
  MIDPOINT_THRESHOLD: 50,
} as const;

export const checkStochasticRecoveryCondition = async (
  klines: Kline[],
  direction: PositionSide
): Promise<StochasticFilterResult> => {
  const { K_PERIOD, K_SMOOTHING, D_PERIOD, OVERSOLD_THRESHOLD, OVERBOUGHT_THRESHOLD } =
    STOCHASTIC_FILTER;
  const { MIDPOINT_THRESHOLD } = STOCHASTIC_RECOVERY;

  const minRequired = K_PERIOD + K_SMOOTHING + D_PERIOD;

  if (klines.length < minRequired) {
    return {
      isAllowed: true,
      currentK: null,
      currentD: null,
      isOversold: false,
      isOverbought: false,
      reason: `Insufficient klines for Stochastic Recovery calculation (${klines.length} < ${minRequired}) - soft pass`,
    };
  }

  const stochResult = await pineService.computeMulti('stoch', klines, { period: K_PERIOD, smoothK: K_SMOOTHING });
  const kValues = stochResult['k'] ?? [];
  const dValues = stochResult['d'] ?? [];

  const lastIndex = kValues.length - 1;
  const currentK = kValues[lastIndex] ?? null;
  const currentD = dValues[lastIndex] ?? null;

  if (currentK === null || currentK === undefined) {
    return {
      isAllowed: true,
      currentK: null,
      currentD: null,
      isOversold: false,
      isOverbought: false,
      reason: 'Stochastic Recovery calculation returned null - soft pass',
    };
  }

  const isOversold = currentK < OVERSOLD_THRESHOLD;
  const isOverbought = currentK > OVERBOUGHT_THRESHOLD;

  let isAllowed: boolean;
  let reason: string;

  if (direction === 'LONG') {
    if (currentK >= MIDPOINT_THRESHOLD) {
      isAllowed = false;
      reason = `LONG blocked: Slow Stoch K (${currentK.toFixed(2)}) already crossed midpoint (≥ ${MIDPOINT_THRESHOLD})`;
    } else {
      const wentBelowOversold = reachedExtremeSinceMidpoint(kValues, 'below');
      if (wentBelowOversold) {
        isAllowed = true;
        reason = `LONG allowed: Slow Stoch K (${currentK.toFixed(2)}) recovering from oversold, below midpoint (${MIDPOINT_THRESHOLD})`;
      } else {
        isAllowed = false;
        reason = `LONG blocked: Slow Stoch K (${currentK.toFixed(2)}) did not go below ${OVERSOLD_THRESHOLD} since it was above the midpoint`;
      }
    }
  } else {
    if (currentK <= MIDPOINT_THRESHOLD) {
      isAllowed = false;
      reason = `SHORT blocked: Slow Stoch K (${currentK.toFixed(2)}) already crossed midpoint (≤ ${MIDPOINT_THRESHOLD})`;
    } else {
      const wentAboveOverbought = reachedExtremeSinceMidpoint(kValues, 'above');
      if (wentAboveOverbought) {
        isAllowed = true;
        reason = `SHORT allowed: Slow Stoch K (${currentK.toFixed(2)}) recovering from overbought, above midpoint (${MIDPOINT_THRESHOLD})`;
      } else {
        isAllowed = false;
        reason = `SHORT blocked: Slow Stoch K (${currentK.toFixed(2)}) did not go above ${OVERBOUGHT_THRESHOLD} since it was below the midpoint`;
      }
    }
  }

  return {
    isAllowed,
    currentK,
    currentD: currentD ?? null,
    isOversold,
    isOverbought,
    reason,
  };
};

type StochasticSide = 'below' | 'above';

const reachedExtremeSinceMidpoint = (kValues: (number | null)[], side: StochasticSide): boolean => {
  const { OVERSOLD_THRESHOLD, OVERBOUGHT_THRESHOLD } = STOCHASTIC_FILTER;
  const { MIDPOINT_THRESHOLD } = STOCHASTIC_RECOVERY;

  for (let index = kValues.length - 1; index >= 0; index -= 1) {
    const k = kValues[index];
    if (k === null || k === undefined) continue;
    if (side === 'below' ? k < OVERSOLD_THRESHOLD : k > OVERBOUGHT_THRESHOLD) return true;
    if (side === 'below' ? k >= MIDPOINT_THRESHOLD : k <= MIDPOINT_THRESHOLD) return false;
  }

  return false;
};
