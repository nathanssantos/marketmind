import type { Kline, BacktestConfig, BacktestResult } from '@marketmind/types';
import { TIME_MS } from '../../constants';
import { BacktestEngine } from './BacktestEngine';
import { withParameters } from './backtest-parameters';
import { combineRanges, type ParameterRange } from './parameter-grid';
import { clampToUnit, mean } from './statistics';

export interface WalkForwardConfig {
  trainingWindowMonths: number;
  testingWindowMonths: number;
  stepMonths: number;
  minWindowCount: number;
}

export interface OptimizationResult {
  parameters: Record<string, number>;
  score: number;
  sharpeRatio: number;
  profitFactor: number;
  maxDrawdown: number;
}

export interface WalkForwardWindow {
  windowIndex: number;
  trainingStart: number;
  trainingEnd: number;
  testingStart: number;
  testingEnd: number;
  trainingKlines: Kline[];
  testingKlines: Kline[];
  optimizationResult: OptimizationResult | null;
  testResult: BacktestResult | null;
}

export interface WalkForwardMetrics {
  avgInSampleSharpe: number;
  avgOutOfSampleSharpe: number;
  degradation: number;
  totalTrades: number;
  overallWinRate: number;
  overallProfitFactor: number;
  overallMaxDrawdown: number;
}

export interface WalkForwardSummary {
  aggregatedMetrics: WalkForwardMetrics;
  degradation: number;
  isRobust: boolean;
}

export interface WalkForwardResult {
  windows: WalkForwardWindow[];
  aggregatedMetrics: WalkForwardMetrics;
  isRobust: boolean;
  degradationThreshold: number;
}

export const DEGRADATION_THRESHOLD = 0.3;

const DEFAULT_CONFIG: WalkForwardConfig = {
  trainingWindowMonths: 6,
  testingWindowMonths: 2,
  stepMonths: 2,
  minWindowCount: 3,
};

const SCORE = {
  SHARPE_WEIGHT: 0.4,
  PROFIT_FACTOR_WEIGHT: 0.3,
  DRAWDOWN_WEIGHT: 0.3,
  FULL_SCORE_SHARPE: 3,
} as const;

const klinesBetween = (klines: Kline[], start: number, end: number): Kline[] =>
  klines.filter(({ openTime }) => openTime >= start && openTime < end);

const windowStartingAt = (klines: Kline[], trainingStart: number, config: WalkForwardConfig): Omit<WalkForwardWindow, 'windowIndex'> => {
  const testingStart = trainingStart + config.trainingWindowMonths * TIME_MS.MONTH;
  const testingEnd = testingStart + config.testingWindowMonths * TIME_MS.MONTH;
  return {
    trainingStart,
    trainingEnd: testingStart,
    testingStart,
    testingEnd,
    trainingKlines: klinesBetween(klines, trainingStart, testingStart),
    testingKlines: klinesBetween(klines, testingStart, testingEnd),
    optimizationResult: null,
    testResult: null,
  };
};

export const createWindows = (klines: Kline[], config: WalkForwardConfig = DEFAULT_CONFIG): WalkForwardWindow[] => {
  const first = klines[0];
  const last = klines.at(-1);
  if (!first || !last) return [];

  const windowDuration = config.trainingWindowMonths * TIME_MS.MONTH + config.testingWindowMonths * TIME_MS.MONTH;
  if (last.openTime - first.openTime < windowDuration) throw new Error('Insufficient data for walk-forward analysis');

  const windows: WalkForwardWindow[] = [];
  for (let start = first.openTime; start + windowDuration <= last.openTime; start += config.stepMonths * TIME_MS.MONTH) {
    const window = windowStartingAt(klines, start, config);
    if (window.trainingKlines.length > 0 && window.testingKlines.length > 0) windows.push({ windowIndex: windows.length, ...window });
  }

  if (windows.length < config.minWindowCount) {
    throw new Error(`Insufficient windows (${windows.length}). Minimum required: ${config.minWindowCount}`);
  }
  return windows;
};

const drawdownShareOf = ({ metrics }: BacktestResult): number => metrics.maxDrawdownPercent / 100;

const scoreOf = (result: BacktestResult): number => {
  const { sharpeRatio = 0, profitFactor } = result.metrics;
  return clampToUnit(sharpeRatio / SCORE.FULL_SCORE_SHARPE) * SCORE.SHARPE_WEIGHT
    + clampToUnit((profitFactor - 1) / 2) * SCORE.PROFIT_FACTOR_WEIGHT
    + Math.max(0, 1 - drawdownShareOf(result)) * SCORE.DRAWDOWN_WEIGHT;
};

export const optimizeWindow = async (
  window: WalkForwardWindow,
  baseConfig: BacktestConfig,
  parameterRanges: ParameterRange[],
): Promise<OptimizationResult> => {
  const engine = new BacktestEngine();
  const period = { startDate: new Date(window.trainingStart).toISOString(), endDate: new Date(window.trainingEnd).toISOString() };

  let best: OptimizationResult | null = null;
  for (const parameters of combineRanges(parameterRanges)) {
    const result = await engine.run({ ...withParameters(baseConfig, parameters), ...period }, window.trainingKlines);
    if (result.status === 'FAILED') continue;

    const score = scoreOf(result);
    if (best && score <= best.score) continue;
    const { sharpeRatio = 0, profitFactor } = result.metrics;
    best = { parameters, score, sharpeRatio, profitFactor, maxDrawdown: drawdownShareOf(result) };
  }

  if (!best) throw new Error('Optimization failed: no valid results');
  return best;
};

export const testWindow = (
  window: WalkForwardWindow,
  baseConfig: BacktestConfig,
  optimizedParams: Record<string, number>,
): Promise<BacktestResult> => {
  const period = { startDate: new Date(window.testingStart).toISOString(), endDate: new Date(window.testingEnd).toISOString() };
  return new BacktestEngine().run({ ...withParameters(baseConfig, optimizedParams), ...period }, [...window.trainingKlines, ...window.testingKlines]);
};

const averageSharpe = (ratios: (number | undefined)[]): number =>
  mean(ratios.map((ratio) => ratio ?? 0).filter((ratio) => !isNaN(ratio)));

const degradationOf = (inSampleSharpe: number, outOfSampleSharpe: number): number => {
  if (inSampleSharpe > 0) return (inSampleSharpe - outOfSampleSharpe) / inSampleSharpe;
  return outOfSampleSharpe > 0 ? -1 : 0;
};

const sumOver = (results: BacktestResult[], valueOf: (pnls: number[]) => number): number =>
  results.reduce((sum, { trades }) => sum + valueOf(trades.map(({ pnl }) => pnl ?? 0)), 0);

const totalOf = (values: number[]): number => values.reduce((sum, value) => sum + value, 0);

export const summarizeWindows = (windows: WalkForwardWindow[]): WalkForwardSummary => {
  const avgInSampleSharpe = averageSharpe(windows.map(({ optimizationResult }) => optimizationResult?.sharpeRatio));
  const avgOutOfSampleSharpe = averageSharpe(windows.map(({ testResult }) => testResult?.metrics.sharpeRatio));
  const degradation = degradationOf(avgInSampleSharpe, avgOutOfSampleSharpe);

  const tests = windows.map(({ testResult }) => testResult).filter((result) => result !== null);
  const totalTrades = sumOver(tests, (pnls) => pnls.length);
  const totalWins = sumOver(tests, (pnls) => pnls.filter((pnl) => pnl > 0).length);
  const grossProfit = sumOver(tests, (pnls) => totalOf(pnls.filter((pnl) => pnl > 0)));
  const grossLoss = Math.abs(sumOver(tests, (pnls) => totalOf(pnls.filter((pnl) => pnl <= 0))));

  return {
    aggregatedMetrics: {
      avgInSampleSharpe,
      avgOutOfSampleSharpe,
      degradation: avgInSampleSharpe > 0 ? degradation : 0,
      totalTrades,
      overallWinRate: totalTrades > 0 ? totalWins / totalTrades : 0,
      overallProfitFactor: grossLoss > 0 ? grossProfit / grossLoss : 0,
      overallMaxDrawdown: Math.max(0, ...tests.map(drawdownShareOf)),
    },
    degradation,
    isRobust: degradation <= DEGRADATION_THRESHOLD,
  };
};

export const runWalkForward = async (
  klines: Kline[],
  baseConfig: BacktestConfig,
  parameterRanges: ParameterRange[],
  config: WalkForwardConfig = DEFAULT_CONFIG,
): Promise<WalkForwardResult> => {
  const windows = createWindows(klines, config);
  for (const window of windows) {
    window.optimizationResult = await optimizeWindow(window, baseConfig, parameterRanges);
    window.testResult = await testWindow(window, baseConfig, window.optimizationResult.parameters);
  }

  const { aggregatedMetrics, isRobust } = summarizeWindows(windows);
  return { windows, aggregatedMetrics, isRobust, degradationThreshold: DEGRADATION_THRESHOLD };
};
