import type { Kline } from '@marketmind/types';
import { logger } from '../../logging/logger';
import { PineIndicatorService } from '../pine/PineIndicatorService';

export interface DynamicPyramidConfig {
  useAtr: boolean;
  useAdx: boolean;
  useRsi: boolean;
  adxThreshold: number;
  rsiLowerBound: number;
  rsiUpperBound: number;
  baseMinDistance: number;
  baseScaleFactor: number;
  leverage: number;
  leverageAware: boolean;
}

export interface DynamicPyramidEvaluation {
  canPyramid: boolean;
  adjustedMinDistance: number;
  adjustedScaleFactor: number;
  adxValue: number | null;
  rsiValue: number | null;
  atrValue: number | null;
  atrRatio: number;
  reason: string;
}

const DEFAULT_ATR_PERIOD = 14;
const DEFAULT_ADX_PERIOD = 14;
const DEFAULT_RSI_PERIOD = 14;

const MIN_KLINES = 30;
const ATR_RATIO_RANGE = { MIN: 0.5, MAX: 2 } as const;
const SCALE_FACTOR_RANGE = { MIN: 0.1, MAX: 1 } as const;

const clamp = (value: number, { MIN, MAX }: { MIN: number; MAX: number }): number => Math.max(MIN, Math.min(MAX, value));

export const calculateLeverageAdjustedScaleFactor = (
  baseScaleFactor: number,
  leverage: number,
  leverageAware: boolean
): number => {
  if (!leverageAware || leverage <= 1) return baseScaleFactor;
  return clamp(baseScaleFactor * (1 / Math.sqrt(leverage)), SCALE_FACTOR_RANGE);
};

const readAtr = async (pineService: PineIndicatorService, klines: Kline[]): Promise<{ atrValue: number | null; atrRatio: number }> => {
  const atrValues = await pineService.compute('atr', klines, { period: DEFAULT_ATR_PERIOD });
  const validAtrValues = atrValues.filter((v): v is number => v !== null && !isNaN(v) && v > 0);
  const currentAtr = validAtrValues.at(-1);
  if (currentAtr === undefined || validAtrValues.length < 2) return { atrValue: null, atrRatio: 1 };

  const avgAtr = validAtrValues.slice(-DEFAULT_ATR_PERIOD).reduce((a, b) => a + b, 0) / Math.min(validAtrValues.length, DEFAULT_ATR_PERIOD);
  return { atrValue: currentAtr, atrRatio: clamp(avgAtr > 0 ? currentAtr / avgAtr : 1, ATR_RATIO_RANGE) };
};

const lastValueOf = (values: (number | null)[]): number | null => values.filter((v) => v !== null).at(-1) ?? null;

const readAdx = async (pineService: PineIndicatorService, klines: Kline[]): Promise<number | null> => {
  const dmiResult = await pineService.computeMulti('dmi', klines, { period: DEFAULT_ADX_PERIOD });
  return lastValueOf(dmiResult['adx'] ?? []);
};

const readRsi = async (pineService: PineIndicatorService, klines: Kline[]): Promise<number | null> =>
  lastValueOf(await pineService.compute('rsi', klines, { period: DEFAULT_RSI_PERIOD }));

export const evaluateDynamicConditions = async (
  klines: Kline[],
  config: DynamicPyramidConfig
): Promise<DynamicPyramidEvaluation> => {
  const evaluation: DynamicPyramidEvaluation = {
    canPyramid: false,
    adjustedMinDistance: config.baseMinDistance,
    adjustedScaleFactor: config.baseScaleFactor,
    adxValue: null,
    rsiValue: null,
    atrValue: null,
    atrRatio: 1,
    reason: 'Insufficient kline data for indicator calculation',
  };
  if (klines.length < MIN_KLINES) return evaluation;

  const pineService = new PineIndicatorService();
  if (config.useAtr) Object.assign(evaluation, await readAtr(pineService, klines));
  evaluation.adjustedMinDistance = config.baseMinDistance * evaluation.atrRatio;

  const { adxThreshold, rsiLowerBound, rsiUpperBound, leverage } = config;
  const adxValue = config.useAdx ? await readAdx(pineService, klines) : null;
  evaluation.adxValue = adxValue;
  if (adxValue !== null && adxValue < adxThreshold) {
    logger.trace({ adxValue, threshold: adxThreshold }, '[DynamicPyramid] ADX below threshold - weak trend');
    return { ...evaluation, reason: `ADX (${adxValue.toFixed(1)}) below threshold (${adxThreshold}) - weak trend` };
  }

  const rsiValue = config.useRsi ? await readRsi(pineService, klines) : null;
  evaluation.rsiValue = rsiValue;
  if (rsiValue !== null && rsiValue > rsiLowerBound && rsiValue < rsiUpperBound) {
    logger.trace({ rsiValue, lowerBound: rsiLowerBound, upperBound: rsiUpperBound }, '[DynamicPyramid] RSI in neutral zone');
    return { ...evaluation, reason: `RSI (${rsiValue.toFixed(1)}) in neutral zone (${rsiLowerBound}-${rsiUpperBound})` };
  }

  const adjustedScaleFactor = calculateLeverageAdjustedScaleFactor(config.baseScaleFactor, leverage, config.leverageAware);

  logger.trace({
    atrRatio: evaluation.atrRatio.toFixed(2),
    adxValue: adxValue?.toFixed(1) ?? 'N/A',
    rsiValue: rsiValue?.toFixed(1) ?? 'N/A',
    adjustedMinDistance: (evaluation.adjustedMinDistance * 100).toFixed(2),
    adjustedScaleFactor: adjustedScaleFactor.toFixed(2),
    leverage,
  }, '[DynamicPyramid] Conditions evaluated');

  return { ...evaluation, canPyramid: true, adjustedScaleFactor, reason: 'Dynamic conditions met' };
};
