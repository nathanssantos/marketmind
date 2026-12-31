import type { BacktestConfig, BacktestMetrics, BacktestResult } from '@marketmind/types';
import { withParameters } from './backtest-parameters';
import { combineRanges, type ParameterRange } from './parameter-grid';
import { mean, standardDeviation } from './statistics';

export type SensitivityMetric = 'sharpeRatio' | 'totalReturn' | 'profitFactor' | 'winRate';

type SensitivityLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface ParameterTestConfig {
  baseConfig: BacktestConfig;
  parametersToTest: ParameterRange[];
  metric: SensitivityMetric;
}

export interface ParameterTestResult {
  parameters: Record<string, number>;
  result: BacktestResult;
  metricValue: number;
}

export interface SensitivityAnalysis {
  parameterName: string;
  results: {
    parameterValue: number;
    metricValue: number;
    percentageChange: number;
  }[];
  sensitivity: SensitivityLevel;
  maxDeviation: number;
  avgDeviation: number;
  recommendedRange: {
    min: number;
    max: number;
  };
}

export interface SensitivityResult {
  allTests: ParameterTestResult[];
  parameterAnalyses: SensitivityAnalysis[];
  bestParameters: Record<string, number>;
  worstParameters: Record<string, number>;
  robustnessScore: number;
  heatmap?: HeatmapCell[];
}

export interface HeatmapCell {
  param1Value: number;
  param2Value: number;
  metricValue: number;
}

export interface ParameterPlateau {
  start: number;
  end: number;
  avgMetric: number;
}

const SENSITIVITY_THRESHOLDS = { MEDIUM: 0.25, HIGH: 0.5, CRITICAL: 1 } as const;
const ROBUSTNESS_SCORES: Record<SensitivityLevel, number> = { LOW: 100, MEDIUM: 70, HIGH: 40, CRITICAL: 0 };
const RECOMMENDED_DEVIATION = 0.2;
const STABLE_DEVIATION = 0.15;
const HIGH_AVERAGE_DEVIATION = 0.4;
const MIN_STABLE_SHARE = 0.3;

const METRIC_VALUES: Record<SensitivityMetric, (metrics: BacktestMetrics) => number> = {
  sharpeRatio: ({ sharpeRatio }) => sharpeRatio ?? 0,
  totalReturn: ({ totalPnlPercent }) => totalPnlPercent,
  profitFactor: ({ profitFactor }) => profitFactor,
  winRate: ({ winRate }) => winRate,
};

const classifySensitivity = (maxDeviation: number): SensitivityLevel => {
  if (maxDeviation >= SENSITIVITY_THRESHOLDS.CRITICAL) return 'CRITICAL';
  if (maxDeviation >= SENSITIVITY_THRESHOLDS.HIGH) return 'HIGH';
  if (maxDeviation >= SENSITIVITY_THRESHOLDS.MEDIUM) return 'MEDIUM';
  return 'LOW';
};

const analyzeParameter = ({ name, min, max }: ParameterRange, allTests: ParameterTestResult[]): SensitivityAnalysis => {
  const tests = allTests
    .map(({ parameters, metricValue }) => ({ parameterValue: parameters[name] ?? 0, metricValue }))
    .sort((a, b) => a.parameterValue - b.parameterValue);
  const averageMetric = mean(tests.map(({ metricValue }) => metricValue));
  const results = tests.map((test) => ({
    ...test,
    percentageChange: averageMetric === 0 ? 0 : (test.metricValue - averageMetric) / Math.abs(averageMetric),
  }));

  const deviations = results.map(({ percentageChange }) => Math.abs(percentageChange));
  const maxDeviation = Math.max(...deviations);
  const stableValues = results
    .filter(({ percentageChange }) => Math.abs(percentageChange) < RECOMMENDED_DEVIATION)
    .map(({ parameterValue }) => parameterValue);

  return {
    parameterName: name,
    results,
    sensitivity: classifySensitivity(maxDeviation),
    maxDeviation,
    avgDeviation: mean(deviations),
    recommendedRange: stableValues.length > 0 ? { min: Math.min(...stableValues), max: Math.max(...stableValues) } : { min, max },
  };
};

const heatmapOf = (allTests: ParameterTestResult[], parameters: ParameterRange[]): HeatmapCell[] | undefined => {
  const [first, second] = parameters;
  if (!first || !second || parameters.length !== 2) return undefined;
  return allTests.map(({ parameters: values, metricValue }) => ({
    param1Value: values[first.name] ?? 0,
    param2Value: values[second.name] ?? 0,
    metricValue,
  }));
};

export const analyzeSensitivity = async (
  { baseConfig, parametersToTest, metric }: ParameterTestConfig,
  runBacktest: (config: BacktestConfig) => Promise<BacktestResult>,
): Promise<SensitivityResult> => {
  const allTests: ParameterTestResult[] = [];
  for (const parameters of combineRanges(parametersToTest)) {
    const result = await runBacktest(withParameters(baseConfig, parameters));
    allTests.push({ parameters, result, metricValue: METRIC_VALUES[metric](result.metrics) });
  }

  const byMetric = [...allTests].sort((a, b) => b.metricValue - a.metricValue);
  const best = byMetric[0];
  const worst = byMetric.at(-1);
  if (!best || !worst) throw new Error('No test results available');

  const parameterAnalyses = parametersToTest.map((range) => analyzeParameter(range, allTests));
  return {
    allTests,
    parameterAnalyses,
    bestParameters: best.parameters,
    worstParameters: worst.parameters,
    robustnessScore: mean(parameterAnalyses.map(({ sensitivity }) => ROBUSTNESS_SCORES[sensitivity])),
    heatmap: heatmapOf(allTests, parametersToTest),
  };
};

export const findOptimalPlateau = ({ results }: SensitivityAnalysis, minPlateauSize = 3): ParameterPlateau | null => {
  let best: ParameterPlateau | null = null;
  let bestScore = -Infinity;

  for (let start = 0; start <= results.length - minPlateauSize; start++) {
    for (let end = start + minPlateauSize; end <= results.length; end++) {
      const plateau = results.slice(start, end);
      const [first, last] = [plateau[0], plateau.at(-1)];
      const metricValues = plateau.map(({ metricValue }) => metricValue);
      const avgMetric = mean(metricValues);
      const score = avgMetric - standardDeviation(metricValues) * 2;
      if (!first || !last || score <= bestScore) continue;
      bestScore = score;
      best = { start: first.parameterValue, end: last.parameterValue, avgMetric };
    }
  }

  return best;
};

export const detectOverOptimization = (
  { parameterName, sensitivity, avgDeviation, results }: SensitivityAnalysis,
): { isOverOptimized: boolean; reason: string } => {
  if (sensitivity === 'CRITICAL') {
    return {
      isOverOptimized: true,
      reason: `Parameter ${parameterName} shows critical sensitivity (>${SENSITIVITY_THRESHOLDS.CRITICAL * 100}% deviation)`,
    };
  }
  if (sensitivity === 'HIGH' && avgDeviation > HIGH_AVERAGE_DEVIATION) {
    return { isOverOptimized: true, reason: `Parameter ${parameterName} shows high average deviation (${(avgDeviation * 100).toFixed(1)}%)` };
  }

  const stableShare = results.filter(({ percentageChange }) => Math.abs(percentageChange) < STABLE_DEVIATION).length / results.length;
  if (stableShare < MIN_STABLE_SHARE) {
    return { isOverOptimized: true, reason: `Only ${(stableShare * 100).toFixed(1)}% of parameter values show stable performance` };
  }
  return { isOverOptimized: false, reason: 'Parameter shows acceptable robustness' };
};
