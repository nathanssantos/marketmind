import type { BacktestConfig, BacktestTrade, BacktestMetrics, FibLevel, TradingSetup } from '@marketmind/types';
import type { Performance, PerformanceByDirection } from '../shared/performance.js';
import type { ResumableProgress } from '../shared/resumable-progress.js';
import type { SweptFilter, SwingRange } from './plan.js';

export type RunConfig = Omit<BacktestConfig, 'symbol' | 'interval'>;
export type ConfigOverrides = Partial<RunConfig>;
export type FilterOverrides = Partial<Record<SweptFilter, boolean>>;

export interface NamedOverrides {
  name: string;
  overrides: ConfigOverrides;
}

export interface RunOutcome {
  trades: BacktestTrade[];
  metrics: BacktestMetrics;
  setupDetections: TradingSetup[];
}

export interface Stage1Analysis {
  topValues: {
    fibonacciTargetLevelLong: FibLevel[];
    fibonacciTargetLevelShort: FibLevel[];
    maxFibonacciEntryProgressPercent: number[];
    minRiskRewardRatioLong: number[];
    minRiskRewardRatioShort: number[];
  };
  filterOverrides: FilterOverrides;
  swingRange: SwingRange;
}

export interface BacktestResultRow extends Performance, PerformanceByDirection {
  stage: string;
  configId: string;
  fibLong: FibLevel;
  fibShort: FibLevel;
  entryProgress: number;
  rrLong: number;
  rrShort: number;
  symbol: string;
  timeframe: string;
}

export interface TrailingStopCombo {
  name: string;
  activationLong: number;
  activationShort: number;
  distanceLong: number;
  distanceShort: number;
  stopOffset: number;
}

export interface TrailingStopResultRow extends Omit<TrailingStopCombo, 'name'>, Omit<Performance, 'profitFactor'>, PerformanceByDirection {
  configId: string;
  baseConfigId: string;
  symbol: string;
  timeframe: string;
  trailingStopExits: number;
  takeProfitExits: number;
  stopLossExits: number;
}

export interface OptimizationResults {
  stage1Results: BacktestResultRow[];
  stage2Results: BacktestResultRow[];
  stage3Results: TrailingStopResultRow[];
  baselineResults: BacktestResultRow[];
}

export interface OptimizationData extends OptimizationResults {
  completed: string[];
}

export type OptimizationProgress = ResumableProgress<OptimizationData>;
