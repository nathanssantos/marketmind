import type { FilterResults, Kline, SetupStrategyType } from '@marketmind/types';
import { latestIndicators, latestValueOf } from '../pine/latest-indicators';
import { getStrategyStrategyType } from './strategy-filter-types';

export type MarketRegimeResult = NonNullable<FilterResults['marketRegime']>;

const ADX_PERIOD = 14;
const ATR_PERIOD = 14;
const STRONG_TREND_THRESHOLD = 25;
const WEAK_TREND_THRESHOLD = 20;
const ATR_LOOKBACK = 100;
const MIN_KLINES_REQUIRED = 35;
const VOLATILITY_PERCENTILES = { LOW: 20, NORMAL: 80, HIGH: 95 } as const;

const isKnown = (value: number | null): value is number => value !== null && !isNaN(value);

const percentileOf = (value: number, values: number[]): number =>
  (values.filter((other) => other <= value).length / values.length) * 100;

const volatilityLevelOf = (percentile: number | null): MarketRegimeResult['volatilityLevel'] => {
  if (percentile === null) return 'NORMAL';
  if (percentile < VOLATILITY_PERCENTILES.LOW) return 'LOW';
  if (percentile <= VOLATILITY_PERCENTILES.NORMAL) return 'NORMAL';
  return percentile <= VOLATILITY_PERCENTILES.HIGH ? 'HIGH' : 'EXTREME';
};

const regimeOf = (
  adx: number,
  volatilityLevel: MarketRegimeResult['volatilityLevel'],
): { regime: MarketRegimeResult['regime']; recommendedStrategy: SetupStrategyType } => {
  if (volatilityLevel === 'EXTREME') return { regime: 'VOLATILE', recommendedStrategy: 'ANY' };
  if (adx >= STRONG_TREND_THRESHOLD) return { regime: 'TRENDING', recommendedStrategy: 'TREND_FOLLOWING' };
  if (adx >= WEAK_TREND_THRESHOLD) return { regime: 'WEAK_TREND', recommendedStrategy: 'ANY' };
  return { regime: 'RANGING', recommendedStrategy: 'MEAN_REVERSION' };
};

const withoutData = (missing: string): MarketRegimeResult => ({
  isAllowed: false,
  regime: 'RANGING',
  adx: null,
  plusDI: null,
  minusDI: null,
  atr: null,
  atrPercentile: null,
  volatilityLevel: 'NORMAL',
  recommendedStrategy: 'ANY',
  reason: `No data: ${missing}`,
});

export const checkMarketRegime = async (klines: Kline[], setupType: string): Promise<MarketRegimeResult> => {
  if (klines.length < MIN_KLINES_REQUIRED) return withoutData(`insufficient klines (${klines.length} < ${MIN_KLINES_REQUIRED})`);

  const [dmi, atrValues] = await Promise.all([
    latestIndicators.computeMulti('dmi', klines, { period: ADX_PERIOD }),
    latestIndicators.compute('atr', klines, { period: ATR_PERIOD }, { latest: ATR_LOOKBACK }),
  ]);
  const adx = latestValueOf(dmi['adx']);
  const latestAtr = latestValueOf(atrValues);
  const readings = {
    plusDI: latestValueOf(dmi['plusDI']),
    minusDI: latestValueOf(dmi['minusDI']),
    atr: isKnown(latestAtr) ? latestAtr : null,
  };
  if (!isKnown(adx)) return { ...withoutData('ADX calculation incomplete'), ...readings };

  const atrPercentile = readings.atr === null ? null : percentileOf(readings.atr, atrValues.slice(-ATR_LOOKBACK).filter(isKnown));
  const volatilityLevel = volatilityLevelOf(atrPercentile);
  const { regime, recommendedStrategy } = regimeOf(adx, volatilityLevel);
  const strategyType = getStrategyStrategyType(setupType);
  const isAllowed = strategyType === 'ANY' || recommendedStrategy === 'ANY' || strategyType === recommendedStrategy;
  const strength = `(ADX: ${adx.toFixed(1)})`;

  return {
    ...readings,
    isAllowed,
    regime,
    adx,
    atrPercentile,
    volatilityLevel,
    recommendedStrategy,
    reason: isAllowed
      ? `Setup allowed: ${setupType} compatible with ${regime} regime ${strength}`
      : `Setup blocked: ${setupType} is ${strategyType} but market is ${regime} ${strength}`,
  };
};
