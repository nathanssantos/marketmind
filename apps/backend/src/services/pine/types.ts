import type { Kline, TradingSetup } from '@marketmind/types';

export interface PineStrategyMetadata {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  tags: string[];
  status: string;
  enabled: boolean;
  parameters: Record<string, PineParameterMeta>;
  filters: PineStrategyFilters;
  recommendedTimeframes?: PineRecommendedTimeframes;
  backtestSummary?: Record<string, unknown>;
  requiresTimeframes: string[];
  testedTimeframes: string[];
}

interface PineParameterMeta {
  default: number;
  min?: number;
  max?: number;
  step?: number;
  description?: string;
}

interface PineStrategyFilters {
  minConfidence?: number;
  minRiskReward?: number;
  strategyType?: string;
  momentumType?: string;
  volumeType?: string;
}

interface PineRecommendedTimeframes {
  primary?: string;
  secondary?: string[];
  avoid?: string[];
  notes?: string;
}

export interface StrategyPlots {
  signal: number | null;
  stopLoss: number | null;
  takeProfit: number | null;
  confidence: number | null;
  exitSignal: number | null;
}

export interface PineStrategy {
  metadata: PineStrategyMetadata;
  plotsOf?: (klines: readonly Kline[]) => StrategyPlots[];
  source: string;
  filePath: string;
}

export interface PinePlotEntry {
  title: string;
  time: number;
  value: number | null;
  options: Record<string, unknown>;
}

export interface PineRunOptions {
  parameterOverrides?: Record<string, number | string | boolean>;
  minConfidence?: number;
  minRiskReward?: number;
  primaryTimeframe?: string;
  secondaryKlines?: Record<string, Kline[]>;
}

export interface PineDetectionResult {
  setup: TradingSetup | null;
  confidence: number;
  triggerKlineIndex?: number;
  exitSignals?: (number | null)[];
}
