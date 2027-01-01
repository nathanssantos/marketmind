import { FILTER_DEFAULTS, type FibLevel, type TimeInterval } from '@marketmind/types';
import { DEFAULT_ENABLED_SETUPS } from '../../../src/constants/index.js';
import { PRODUCTION_FILTERS, PRODUCTION_TRADING } from '../shared/production-config.js';
import { reportDirectory } from '../shared/report.js';

export const QUICK_MODE = process.argv.includes('--quick');

export const SYMBOLS = QUICK_MODE ? ['BTCUSDT'] : ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'];
export const TIMEFRAMES: TimeInterval[] = QUICK_MODE ? ['4h', '1d'] : ['1h'];
export const ACTIVE_STRATEGIES = [...DEFAULT_ENABLED_SETUPS];

export const OUTPUT_DIRECTORY = reportDirectory('production-optimization');

export const PRODUCTION_BASE = {
  ...PRODUCTION_TRADING,
  ...PRODUCTION_FILTERS,
  startDate: '2023-02-13',
  endDate: '2026-02-13',
  setupTypes: ACTIVE_STRATEGIES,
  useFvgFilter: FILTER_DEFAULTS.useFvgFilter,
};

interface ParameterGrid {
  fibonacciTargetLevelLong: FibLevel[];
  fibonacciTargetLevelShort: FibLevel[];
  maxFibonacciEntryProgressPercent: number[];
  minRiskRewardRatioLong: number[];
  minRiskRewardRatioShort: number[];
}

const FULL_PARAMETER_GRID: ParameterGrid = {
  fibonacciTargetLevelLong: ['1.272', '1.618', '2', '2.618', '3.618'],
  fibonacciTargetLevelShort: ['1', '1.272', '1.618', '2', '2.618'],
  maxFibonacciEntryProgressPercent: [61.8, 78.6, 100, 127.2],
  minRiskRewardRatioLong: [0.5, 0.75, 1.0, 1.5],
  minRiskRewardRatioShort: [0.5, 0.75, 1.0, 1.5],
};

const QUICK_PARAMETER_GRID: ParameterGrid = {
  fibonacciTargetLevelLong: ['1.272', '2', '3.618'],
  fibonacciTargetLevelShort: ['1', '1.618', '2.618'],
  maxFibonacciEntryProgressPercent: [78.6, 100, 127.2],
  minRiskRewardRatioLong: [0.5, 1.0, 1.5],
  minRiskRewardRatioShort: [0.5, 1.0, 1.5],
};

export const PARAMETER_GRID = QUICK_MODE ? QUICK_PARAMETER_GRID : FULL_PARAMETER_GRID;

export const SWEPT_FILTERS = [
  'useStochasticRecoveryFilter',
  'useStochasticFilter',
  'useMomentumTimingFilter',
  'useBtcCorrelationFilter',
  'useVolumeFilter',
  'useDirectionFilter',
  'useAdxFilter',
  'useTrendFilter',
  'useChoppinessFilter',
  'useSuperTrendFilter',
  'useMarketRegimeFilter',
  'useBollingerSqueezeFilter',
  'useVwapFilter',
  'useMtfFilter',
  'useStochasticHtfFilter',
  'useStochasticRecoveryHtfFilter',
  'useFundingFilter',
  'useFvgFilter',
] as const;

export type SweptFilter = (typeof SWEPT_FILTERS)[number];

export const SWING_RANGES = ['nearest', 'extended'] as const;

export type SwingRange = (typeof SWING_RANGES)[number];

export const TRAILING_STOP_GRID = {
  activationPercentLong: [50, 70, 90, 100, 127.2],
  activationPercentShort: [50, 70, 80, 100, 127.2],
  distancePercentLong: [20, 30, 40, 50, 60],
  distancePercentShort: [15, 20, 30, 40, 50],
  stopOffsetPercent: [0, 0.001, 0.002, 0.003, 0.005],
};

const PRODUCTION_FILTER_STATES: Partial<Record<SweptFilter, boolean>> = PRODUCTION_BASE;

export const isProductionFilterOn = (filter: SweptFilter): boolean => PRODUCTION_FILTER_STATES[filter] ?? false;
