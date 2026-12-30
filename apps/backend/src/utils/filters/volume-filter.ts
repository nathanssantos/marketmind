import { latestIndicators } from '../../services/pine/latest-indicators';
import type { Kline, ObvTrend, PositionSide, SetupVolumeType, VolumeFilterConfig, VolumeFilterResult } from '@marketmind/types';
import { FILTER_DEFAULTS } from '@marketmind/types';
import { getStrategyVolumeType } from './strategy-filter-types';

const VOLUME_AVG_PERIOD = 20;
const BREAKOUT_MULTIPLIER = 1.5;
const PULLBACK_MULTIPLIER = 1.0;
const MIN_KLINES_REQUIRED = 25;

export const VOLUME_FILTER = {
  VOLUME_AVG_PERIOD,
  BREAKOUT_MULTIPLIER,
  PULLBACK_MULTIPLIER,
  MIN_KLINES_REQUIRED,
} as const;

export type { ObvTrend, SetupVolumeType, VolumeFilterConfig, VolumeFilterResult };

const OBV_DEFAULTS: Record<PositionSide, { useObv: boolean; obvLookback: number }> = {
  LONG: { useObv: FILTER_DEFAULTS.useObvCheckLong, obvLookback: FILTER_DEFAULTS.volumeFilterObvLookbackLong },
  SHORT: { useObv: FILTER_DEFAULTS.useObvCheckShort, obvLookback: FILTER_DEFAULTS.volumeFilterObvLookbackShort },
};

const getDirectionalConfig = (
  direction: PositionSide,
  config?: VolumeFilterConfig
): { breakoutMult: number; pullbackMult: number; useObv: boolean; obvLookback: number } => {
  const directionalConfig = direction === 'LONG' ? config?.longConfig : config?.shortConfig;

  return {
    breakoutMult: directionalConfig?.breakoutMultiplier ?? config?.breakoutMultiplier ?? BREAKOUT_MULTIPLIER,
    pullbackMult: directionalConfig?.pullbackMultiplier ?? config?.pullbackMultiplier ?? PULLBACK_MULTIPLIER,
    useObv: directionalConfig?.useObvCheck ?? config?.useObvCheck ?? OBV_DEFAULTS[direction].useObv,
    obvLookback: directionalConfig?.obvLookback ?? config?.obvLookback ?? OBV_DEFAULTS[direction].obvLookback,
  };
};

export const getSetupVolumeType = (setupType: string): SetupVolumeType => {
  return getStrategyVolumeType(setupType);
};

const calculateVolumeAverage = (klines: Kline[], period: number): number | null => {
  if (klines.length < period) return null;

  let sum = 0;
  const startIdx = klines.length - period - 1;
  for (let i = startIdx; i < klines.length - 1; i++) {
    const kline = klines[i];
    if (!kline) continue;
    sum += parseFloat(String(kline.volume));
  }

  return sum / period;
};

const getObvTrend = (obvValues: (number | null)[], lookback: number): ObvTrend => {
  const validValues = obvValues.filter((v): v is number => v !== null);
  if (validValues.length < lookback + 1) return 'FLAT';

  const recent = validValues.slice(-lookback);
  const prev = validValues.slice(-lookback - 1, -1);

  if (recent.length === 0 || prev.length === 0) return 'FLAT';

  let risingCount = 0;
  let fallingCount = 0;

  for (let i = 0; i < Math.min(recent.length, prev.length); i++) {
    const r = recent[i];
    const p = prev[i];
    if (r === undefined || p === undefined) continue;
    if (r > p) risingCount++;
    else if (r < p) fallingCount++;
  }

  if (risingCount > fallingCount) return 'RISING';
  if (fallingCount > risingCount) return 'FALLING';
  return 'FLAT';
};

export const checkVolumeCondition = async (
  klines: Kline[],
  direction: PositionSide,
  setupType: string,
  config?: VolumeFilterConfig
): Promise<VolumeFilterResult> => {
  const { breakoutMult, pullbackMult, useObv, obvLookback } = getDirectionalConfig(direction, config);

  if (klines.length < MIN_KLINES_REQUIRED) {
    return {
      isAllowed: false,
      currentVolume: null,
      averageVolume: null,
      volumeRatio: null,
      isVolumeSpike: false,
      obvTrend: 'FLAT',
      reason: `No data: insufficient klines (${klines.length} < ${MIN_KLINES_REQUIRED})`,
    };
  }

  const volumeType = getSetupVolumeType(setupType);
  const requiredMultiplier = volumeType === 'BREAKOUT' ? breakoutMult : pullbackMult;

  const lastKline = klines[klines.length - 1];
  if (!lastKline) {
    return {
      isAllowed: false,
      currentVolume: null,
      averageVolume: null,
      volumeRatio: null,
      isVolumeSpike: false,
      obvTrend: 'FLAT',
      reason: 'No data: Last kline not found',
    };
  }

  const currentVolume = parseFloat(String(lastKline.volume));
  const averageVolume = calculateVolumeAverage(klines, VOLUME_AVG_PERIOD);

  if (averageVolume === null || averageVolume === 0) {
    return {
      isAllowed: false,
      currentVolume,
      averageVolume: null,
      volumeRatio: null,
      isVolumeSpike: false,
      obvTrend: 'FLAT',
      reason: 'No data: Volume average calculation failed',
    };
  }

  const volumeRatio = currentVolume / averageVolume;
  const isVolumeSpike = requiredMultiplier > 0 ? volumeRatio >= requiredMultiplier : true;

  const obvValues = await latestIndicators.compute('obv', klines, {}, { latest: obvLookback + 1 });
  const obvTrend = getObvTrend(obvValues, obvLookback);

  const obvAligned = !useObv || (
    (direction === 'LONG' && obvTrend !== 'FALLING') ||
    (direction === 'SHORT' && obvTrend !== 'RISING')
  );

  if (volumeType === 'BREAKOUT' && requiredMultiplier > 0 && !isVolumeSpike) {
    return {
      isAllowed: false,
      currentVolume,
      averageVolume,
      volumeRatio,
      isVolumeSpike,
      obvTrend,
      reason: `Breakout blocked: volume ratio (${volumeRatio.toFixed(2)}x) < required (${requiredMultiplier}x)`,
    };
  }

  if (useObv && !obvAligned) {
    return {
      isAllowed: false,
      currentVolume,
      averageVolume,
      volumeRatio,
      isVolumeSpike,
      obvTrend,
      reason: `${direction} blocked: OBV trend (${obvTrend}) not aligned`,
    };
  }

  return {
    isAllowed: true,
    currentVolume,
    averageVolume,
    volumeRatio,
    isVolumeSpike,
    obvTrend,
    reason: `Volume confirmed: ratio ${volumeRatio.toFixed(2)}x, OBV ${obvTrend}${!useObv ? ' (OBV check disabled)' : ''}`,
  };
};
