import { FILTER_DEFAULTS, type BacktestConfig } from '@marketmind/types';

export interface FilterPreset {
  id: string;
  label: string;
  overrides: Partial<BacktestConfig>;
}

export const BASELINE_PRESET_ID = 'baseline';
export const FVG_PRESET_ID = 'smc-filter';

const ALL_FILTERS_OFF = {
  useTrendFilter: false,
  useAdxFilter: false,
  useChoppinessFilter: false,
  useVwapFilter: false,
  useMomentumTimingFilter: false,
  useBtcCorrelationFilter: false,
  useVolumeFilter: false,
  useMarketRegimeFilter: false,
  useDirectionFilter: false,
  useFundingFilter: false,
  useStochasticFilter: false,
  useStochasticRecoveryFilter: false,
  useFvgFilter: false,
};

const DEFAULT_TREND_FILTERS = {
  useTrendFilter: FILTER_DEFAULTS.useTrendFilter,
  useAdxFilter: FILTER_DEFAULTS.useAdxFilter,
  useChoppinessFilter: FILTER_DEFAULTS.useChoppinessFilter,
};

export const FILTER_PRESETS: FilterPreset[] = [
  {
    id: BASELINE_PRESET_ID,
    label: 'Baseline (production defaults)',
    overrides: {
      ...DEFAULT_TREND_FILTERS,
      useVwapFilter: FILTER_DEFAULTS.useVwapFilter,
      useMomentumTimingFilter: FILTER_DEFAULTS.useMomentumTimingFilter,
      useBtcCorrelationFilter: FILTER_DEFAULTS.useBtcCorrelationFilter,
      useVolumeFilter: FILTER_DEFAULTS.useVolumeFilter,
      useMarketRegimeFilter: FILTER_DEFAULTS.useMarketRegimeFilter,
      useDirectionFilter: FILTER_DEFAULTS.useDirectionFilter,
      useFundingFilter: FILTER_DEFAULTS.useFundingFilter,
      useStochasticFilter: FILTER_DEFAULTS.useStochasticFilter,
      useStochasticRecoveryFilter: FILTER_DEFAULTS.useStochasticRecoveryFilter,
      useFvgFilter: false,
    },
  },
  {
    id: 'trend-only',
    label: 'Trend + ADX filters',
    overrides: {
      ...ALL_FILTERS_OFF,
      useTrendFilter: true,
      useAdxFilter: true,
      useChoppinessFilter: FILTER_DEFAULTS.useChoppinessFilter,
    },
  },
  {
    id: 'regime',
    label: 'Market regime filter',
    overrides: {
      ...ALL_FILTERS_OFF,
      ...DEFAULT_TREND_FILTERS,
      useVwapFilter: FILTER_DEFAULTS.useVwapFilter,
      useMarketRegimeFilter: true,
    },
  },
  {
    id: FVG_PRESET_ID,
    label: 'FVG (Smart Money) filter',
    overrides: {
      ...ALL_FILTERS_OFF,
      ...DEFAULT_TREND_FILTERS,
      useFvgFilter: true,
      fvgFilterProximityPercent: 0.5,
    },
  },
  {
    id: 'full-conservative',
    label: 'All trend/regime filters active',
    overrides: {
      ...ALL_FILTERS_OFF,
      useTrendFilter: true,
      useAdxFilter: true,
      useChoppinessFilter: true,
      useVwapFilter: true,
      useMomentumTimingFilter: true,
      useBtcCorrelationFilter: true,
      useVolumeFilter: true,
      useMarketRegimeFilter: true,
    },
  },
  {
    id: 'volume',
    label: 'Volume + momentum timing',
    overrides: {
      ...ALL_FILTERS_OFF,
      ...DEFAULT_TREND_FILTERS,
      useVwapFilter: FILTER_DEFAULTS.useVwapFilter,
      useMomentumTimingFilter: true,
      useVolumeFilter: true,
    },
  },
];
