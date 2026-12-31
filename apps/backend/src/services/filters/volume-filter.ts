import {
  FILTER_DEFAULTS,
  getKlineVolume,
  type BaseFilterResult,
  type Kline,
  type ObvTrend,
  type PositionSide,
  type SetupVolumeType,
  type VolumeFilterConfig,
  type VolumeFilterResult,
} from '@marketmind/types';
import { latestIndicators } from '../pine/latest-indicators';
import { getStrategyVolumeType } from './strategy-filter-types';

const VOLUME_AVG_PERIOD = 20;
const BREAKOUT_MULTIPLIER = 1.5;
const PULLBACK_MULTIPLIER = 1.0;
const MIN_KLINES_REQUIRED = 25;

export type { SetupVolumeType, VolumeFilterConfig, VolumeFilterResult };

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

const averageVolumeBefore = (klines: Kline[]): number =>
  klines.slice(-VOLUME_AVG_PERIOD - 1, -1).reduce((sum, kline) => sum + getKlineVolume(kline), 0) / VOLUME_AVG_PERIOD;

const obvTrendOf = (obvValues: (number | null)[], lookback: number): ObvTrend => {
  const values = obvValues.filter((value) => value !== null).slice(-lookback - 1);
  if (lookback === 0 || values.length < lookback + 1) return 'FLAT';

  const changes = values.slice(1).map((value, index) => value - (values[index] ?? value));
  const balance = changes.filter((change) => change > 0).length - changes.filter((change) => change < 0).length;
  if (balance > 0) return 'RISING';
  return balance < 0 ? 'FALLING' : 'FLAT';
};

const OPPOSING_OBV: Record<PositionSide, ObvTrend> = { LONG: 'FALLING', SHORT: 'RISING' };

const withoutData = (missing: string, currentVolume: number | null = null): VolumeFilterResult => ({
  isAllowed: false,
  currentVolume,
  averageVolume: null,
  volumeRatio: null,
  isVolumeSpike: false,
  obvTrend: 'FLAT',
  reason: `No data: ${missing}`,
});

export const checkVolumeCondition = async (
  klines: Kline[],
  direction: PositionSide,
  setupType: string,
  config?: VolumeFilterConfig,
): Promise<VolumeFilterResult> => {
  const signal = klines.at(-1);
  if (!signal || klines.length < MIN_KLINES_REQUIRED) {
    return withoutData(`insufficient klines (${klines.length} < ${MIN_KLINES_REQUIRED})`);
  }

  const currentVolume = getKlineVolume(signal);
  const averageVolume = averageVolumeBefore(klines);
  if (averageVolume === 0) return withoutData('Volume average calculation failed', currentVolume);

  const { breakoutMult, pullbackMult, useObv, obvLookback } = getDirectionalConfig(direction, config);
  const isBreakout = getStrategyVolumeType(setupType) === 'BREAKOUT';
  const requiredMultiplier = isBreakout ? breakoutMult : pullbackMult;
  const volumeRatio = currentVolume / averageVolume;
  const isVolumeSpike = requiredMultiplier > 0 ? volumeRatio >= requiredMultiplier : true;
  const obvTrend = obvTrendOf(await latestIndicators.compute('obv', klines, {}, { latest: obvLookback + 1 }), obvLookback);

  const verdictOf = (): BaseFilterResult => {
    if (isBreakout && !isVolumeSpike) {
      return { isAllowed: false, reason: `Breakout blocked: volume ratio (${volumeRatio.toFixed(2)}x) < required (${requiredMultiplier}x)` };
    }
    if (useObv && obvTrend === OPPOSING_OBV[direction]) {
      return { isAllowed: false, reason: `${direction} blocked: OBV trend (${obvTrend}) not aligned` };
    }
    const obvNote = useObv ? '' : ' (OBV check disabled)';
    return { isAllowed: true, reason: `Volume confirmed: ratio ${volumeRatio.toFixed(2)}x, OBV ${obvTrend}${obvNote}` };
  };

  return { ...verdictOf(), currentVolume, averageVolume, volumeRatio, isVolumeSpike, obvTrend };
};
