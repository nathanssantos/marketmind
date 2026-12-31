import type {
  BacktestConfig,
  BacktestMetrics,
  FullSystemOptimizationConfig,
  Kline,
  OptimizationResult as FullOptimizationResult,
  OptimizationResultEntry,
  PyramidingConfig,
  TrailingStopOptimizationConfig,
  WalkForwardResult,
} from '@marketmind/types';
import { generateShortId } from '../../utils/id';
import { DEFAULT_PYRAMIDING_CONFIG } from '../pyramiding/pyramiding';
import { DEFAULT_TRAILING_STOP_CONFIG } from '../trailing-stop/trailing-stop';
import { BacktestEngine } from './BacktestEngine';
import { FULL_SYSTEM_SCORE, VALIDATION_WINDOWS, type FullSystemPreset } from './constants';
import { chunk } from './parameter-grid';
import { clampToUnit } from './statistics';
import { DEGRADATION_THRESHOLD, runWalkForward, type WalkForwardMetrics } from './walk-forward';

export type FullSystemCombination = OptimizationResultEntry['params'];

export type WalkForwardValidation = Omit<WalkForwardResult, 'outOfSampleMetrics'> & {
  outOfSampleMetrics: BacktestMetrics | WalkForwardMetrics;
};

export type FullSystemResult = Omit<FullOptimizationResult, 'walkForwardResults'> & {
  walkForwardResults?: WalkForwardValidation[];
};

export interface FullSystemOptions {
  parallelWorkers?: number;
  minTrades?: number;
  onProgress?: (current: number, total: number, currentBest?: OptimizationResultEntry) => void;
  earlyStopDegradationCount?: number;
  minSharpeRatio?: number;
  earlyStopEnabled?: boolean;
}

interface Dataset {
  baseConfig: BacktestConfig;
  klines: Kline[];
}

interface Evaluation {
  entry: OptimizationResultEntry | null;
  isPruned?: boolean;
}

interface Search {
  results: OptimizationResultEntry[];
  completed: number;
  pruned: number;
  best?: OptimizationResultEntry;
  runsSinceBest: number;
  isStoppedEarly: boolean;
}

const scoreOf = ({ sharpeRatio = 0, profitFactor, maxDrawdownPercent, winRate }: BacktestMetrics): number =>
  clampToUnit(sharpeRatio / FULL_SYSTEM_SCORE.FULL_SCORE_SHARPE) * FULL_SYSTEM_SCORE.SHARPE_WEIGHT
  + clampToUnit((profitFactor - 1) / 2) * FULL_SYSTEM_SCORE.PROFIT_FACTOR_WEIGHT
  + Math.max(0, 1 - maxDrawdownPercent / 100) * FULL_SYSTEM_SCORE.DRAWDOWN_WEIGHT
  + (winRate / 100) * FULL_SYSTEM_SCORE.WIN_RATE_WEIGHT;

const recordEvaluation = (search: Search, { entry, isPruned }: Evaluation): void => {
  search.completed++;
  if (isPruned) search.pruned++;
  if (entry) search.results.push(entry);
  const isBest = entry !== null && (!search.best || scoreOf(entry.metrics) > scoreOf(search.best.metrics));
  if (isBest) search.best = entry;
  search.runsSinceBest = isBest ? 0 : search.runsSinceBest + 1;
};

const logSearchEnd = ({ completed, pruned, runsSinceBest, isStoppedEarly }: Search, combinationCount: number): void => {
  if (pruned > 0) console.log(`[FullSystemOptimizer] Pruned ${pruned} combinations with a low Sharpe ratio`);
  if (isStoppedEarly) {
    console.log(`[FullSystemOptimizer] Stopped early at ${completed}/${combinationCount}: ${runsSinceBest} runs without improvement`);
  }
};

const distinct = <Config extends Partial<PyramidingConfig> | Partial<TrailingStopOptimizationConfig>>(configs: Config[]): Config[] => [
  ...new Map(configs.map((config) => [JSON.stringify(config), config])).values(),
];

const withSystemParams = (baseConfig: BacktestConfig, { mlThreshold, pyramiding, trailingStop }: FullSystemCombination): BacktestConfig => {
  const { profitThreshold, scaleFactor, maxEntries } = { ...DEFAULT_PYRAMIDING_CONFIG, ...pyramiding };
  const { minTrailingDistancePercent } = { ...DEFAULT_TRAILING_STOP_CONFIG, ...trailingStop };
  return {
    ...baseConfig,
    minConfidence: mlThreshold * 100,
    strategyParams: {
      ...baseConfig.strategyParams,
      pyramidProfitThreshold: profitThreshold,
      pyramidScaleFactor: scaleFactor,
      pyramidMaxEntries: maxEntries,
      trailingMinDistance: minTrailingDistancePercent,
    },
  };
};

const validateWithWalkForward = async ({ baseConfig, klines }: Dataset, { params, metrics }: OptimizationResultEntry): Promise<WalkForwardValidation> => {
  const validated = {
    windowIndex: 0,
    trainingStart: baseConfig.startDate,
    trainingEnd: baseConfig.endDate,
    testingStart: baseConfig.startDate,
    testingEnd: baseConfig.endDate,
    inSampleMetrics: metrics,
  };
  try {
    const { aggregatedMetrics, isRobust } = await runWalkForward(klines, withSystemParams(baseConfig, params), [], VALIDATION_WINDOWS);
    return {
      ...validated,
      outOfSampleMetrics: aggregatedMetrics,
      degradationPercent: aggregatedMetrics.degradation * 100,
      isRobust,
    };
  } catch (error) {
    console.error('[FullSystemOptimizer] Walk-forward validation error:', error);
    return { ...validated, outOfSampleMetrics: metrics, degradationPercent: 100, isRobust: false };
  }
};

export class FullSystemOptimizer {
  private readonly engine = new BacktestEngine();

  generateCombinations({ mlThresholds, pyramiding, trailingStop }: FullSystemPreset): FullSystemCombination[] {
    const pyramidingConfigs = pyramiding.profitThreshold.flatMap((profitThreshold) =>
      pyramiding.scaleFactor.flatMap((scaleFactor) =>
        pyramiding.maxEntries.map((maxEntries) => ({ profitThreshold, scaleFactor, maxEntries }))));
    const trailingConfigs = trailingStop.minTrailingDistancePercent.map((minTrailingDistancePercent) => ({ minTrailingDistancePercent }));

    return mlThresholds.flatMap((mlThreshold) =>
      pyramidingConfigs.flatMap((pyramidingConfig) =>
        trailingConfigs.map((trailingConfig) => ({ mlThreshold, pyramiding: pyramidingConfig, trailingStop: trailingConfig }))));
  }

  async optimize(
    baseConfig: BacktestConfig,
    klines: Kline[],
    preset: FullSystemPreset,
    options: FullSystemOptions = {},
  ): Promise<FullSystemResult> {
    const { minTrades = 10 } = options;
    const startedAt = Date.now();
    const combinations = this.generateCombinations(preset);
    console.log(`[FullSystemOptimizer] Generated ${combinations.length} combinations`);
    console.log(`[FullSystemOptimizer] Using preset: ${preset.name}`);
    console.log(`[FullSystemOptimizer] Walk-forward validation: ${preset.walkForward ? 'enabled' : 'disabled'}`);

    const dataset = { baseConfig, klines };
    const search = await this.search(dataset, combinations, options);
    logSearchEnd(search, combinations.length);
    const results = [...search.results].sort((a, b) => scoreOf(b.metrics) - scoreOf(a.metrics));
    for (const [index, result] of results.entries()) result.rank = index + 1;
    const walkForwardResults = preset.walkForward && preset.topResultsForValidation > 0
      ? await this.validateTopResults(dataset, results.slice(0, preset.topResultsForValidation))
      : undefined;

    const endedAt = Date.now();
    return {
      id: generateShortId(),
      config: this.describeRun(baseConfig, preset, combinations, minTrades),
      totalCombinations: combinations.length,
      completedCombinations: search.completed,
      results,
      bestResult: results[0],
      walkForwardResults,
      status: 'COMPLETED',
      startTime: new Date(startedAt).toISOString(),
      endTime: new Date(endedAt).toISOString(),
      duration: endedAt - startedAt,
    };
  }

  private async search(dataset: Dataset, combinations: FullSystemCombination[], options: FullSystemOptions): Promise<Search> {
    const { parallelWorkers = 1, onProgress, earlyStopDegradationCount = 50, earlyStopEnabled = true } = options;
    const search: Search = { results: [], completed: 0, pruned: 0, runsSinceBest: 0, isStoppedEarly: false };

    for (const batch of chunk(combinations, Math.max(1, parallelWorkers))) {
      const evaluations = await Promise.all(batch.map((combination) => this.evaluate(dataset, combination, options)));
      for (const evaluation of evaluations) {
        recordEvaluation(search, evaluation);
        onProgress?.(search.completed, combinations.length, search.best);
        search.isStoppedEarly = earlyStopEnabled && search.runsSinceBest >= earlyStopDegradationCount;
        if (search.isStoppedEarly) return search;
      }
    }
    return search;
  }

  private async evaluate(
    { baseConfig, klines }: Dataset,
    params: FullSystemCombination,
    { minTrades = 10, minSharpeRatio = -0.5 }: FullSystemOptions,
  ): Promise<Evaluation> {
    try {
      const { status, metrics } = await this.engine.run(withSystemParams(baseConfig, params), klines);
      if (status === 'FAILED' || metrics.totalTrades < minTrades) return { entry: null };
      if ((metrics.sharpeRatio ?? 0) < minSharpeRatio) return { entry: null, isPruned: true };
      return { entry: { id: generateShortId(), params, metrics } };
    } catch (error) {
      console.error('[FullSystemOptimizer] Error running backtest:', error);
      return { entry: null };
    }
  }

  private async validateTopResults(dataset: Dataset, topResults: OptimizationResultEntry[]): Promise<WalkForwardValidation[]> {
    const validations: WalkForwardValidation[] = [];
    for (const result of topResults) {
      const validation = await validateWithWalkForward(dataset, result);
      result.walkForwardValidated = validation.isRobust;
      result.degradationPercent = validation.degradationPercent;
      validations.push(validation);
    }
    return validations;
  }

  private describeRun(
    { symbol, interval, startDate, endDate, initialCapital }: BacktestConfig,
    { mlThresholds, topResultsForValidation }: FullSystemPreset,
    combinations: FullSystemCombination[],
    minTrades: number,
  ): FullSystemOptimizationConfig {
    const { trainingWindowMonths, testingWindowMonths, stepMonths, minWindowCount } = VALIDATION_WINDOWS;
    return {
      symbol,
      interval,
      startDate,
      endDate,
      initialCapital,
      mlThresholds,
      pyramidingConfigs: distinct(combinations.map(({ pyramiding }) => pyramiding)),
      trailingStopConfigs: distinct(combinations.map(({ trailingStop }) => trailingStop)),
      walkForward: { trainingMonths: trainingWindowMonths, testingMonths: testingWindowMonths, stepMonths, minWindows: minWindowCount },
      minTrades,
      maxDegradation: DEGRADATION_THRESHOLD,
      topResultsForValidation,
    };
  }

  countCombinations(preset: FullSystemPreset): number {
    return this.generateCombinations(preset).length;
  }
}
