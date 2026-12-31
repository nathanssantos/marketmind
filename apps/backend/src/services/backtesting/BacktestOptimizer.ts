import type { BacktestConfig, BacktestMetrics, BacktestResult, Kline } from '@marketmind/types';
import { BacktestEngine } from './BacktestEngine';
import { chunk, generateGrid, validateGrid, type ParameterCombination } from './parameter-grid';
import { mean } from './statistics';

export interface OptimizationConfig {
  baseConfig: BacktestConfig;
  parameterGrid: Record<string, number[]>;
  parallelWorkers?: number;
  sortBy?: keyof BacktestMetrics;
  onProgress?: (current: number, total: number) => void;
}

export interface OptimizationResult {
  params: ParameterCombination;
  config: BacktestConfig;
  result: BacktestResult;
  metrics: BacktestMetrics;
}

export interface OptimizationStatistics {
  totalRuns: number;
  best: Pick<OptimizationResult, 'params' | 'metrics'>;
  worst: Pick<OptimizationResult, 'params' | 'metrics'>;
  average: { winRate: number; totalPnlPercent: number; profitFactor: number; sharpeRatio: number };
}

export interface ResultCriteria {
  minWinRate?: number;
  minProfitFactor?: number;
  minSharpeRatio?: number;
  maxDrawdownPercent?: number;
  minTrades?: number;
}

const BACKTEST_CONFIG_FIELDS = new Set([
  'stopLossPercent',
  'takeProfitPercent',
  'minConfidence',
  'maxPositionSize',
  'commission',
  'maxConcurrentPositions',
  'maxTotalExposure',
  'trailingATRMultiplier',
  'breakEvenAfterR',
]);

const LOWER_IS_BETTER = new Set<keyof BacktestMetrics>(['maxDrawdown', 'maxDrawdownPercent', 'totalCommission']);

const withParams = (baseConfig: BacktestConfig, params: ParameterCombination): BacktestConfig => {
  const entries = Object.entries(params);
  const configParams = entries
    .filter(([name]) => BACKTEST_CONFIG_FIELDS.has(name))
    .map(([name, value]): [string, number] => [name, name === 'maxTotalExposure' ? value / 100 : value]);
  const strategyParams = entries.filter(([name]) => !BACKTEST_CONFIG_FIELDS.has(name));
  return {
    ...baseConfig,
    ...Object.fromEntries(configParams),
    strategyParams: strategyParams.length > 0 ? Object.fromEntries(strategyParams) : undefined,
  };
};

const sortResults = (results: OptimizationResult[], sortBy: keyof BacktestMetrics): OptimizationResult[] => {
  const direction = LOWER_IS_BETTER.has(sortBy) ? 1 : -1;
  return [...results].sort((a, b) => {
    const [left, right] = [a.metrics[sortBy], b.metrics[sortBy]];
    if (left === undefined || right === undefined) return Number(left === undefined) - Number(right === undefined);
    return direction * (left - right);
  });
};

export class BacktestOptimizer {
  private readonly engine = new BacktestEngine();

  async optimize(
    { baseConfig, parameterGrid, parallelWorkers = 1, sortBy = 'totalPnlPercent', onProgress }: OptimizationConfig,
    klines?: Kline[],
  ): Promise<OptimizationResult[]> {
    validateGrid(parameterGrid);
    const combinations = generateGrid(parameterGrid);
    console.log(`[Optimizer] Generated ${combinations.length} parameter combinations`);
    console.log(`[Optimizer] Parallel workers: ${parallelWorkers}`);

    let completed = 0;
    const runAndReport = async (params: ParameterCombination): Promise<OptimizationResult | null> => {
      const result = await this.runSingle(baseConfig, params, klines);
      completed++;
      onProgress?.(completed, combinations.length);
      return result;
    };

    const results: OptimizationResult[] = [];
    for (const batch of chunk(combinations, Math.max(1, parallelWorkers))) {
      const finished = await Promise.all(batch.map(runAndReport));
      results.push(...finished.filter((result) => result !== null));
    }

    console.log(`[Optimizer] Completed ${results.length}/${combinations.length} backtests successfully`);
    return sortResults(results, sortBy);
  }

  private async runSingle(baseConfig: BacktestConfig, params: ParameterCombination, klines?: Kline[]): Promise<OptimizationResult | null> {
    try {
      const config = withParams(baseConfig, params);
      const result = await this.engine.run(config, klines);
      return { params, config, result, metrics: result.metrics };
    } catch (error) {
      console.error('[Optimizer] Error running backtest with params:', params, error);
      return null;
    }
  }

  getStatistics(results: OptimizationResult[]): OptimizationStatistics | null {
    const best = results[0];
    const worst = results.at(-1);
    if (!best || !worst) return null;

    const averageOf = (valueOf: (metrics: BacktestMetrics) => number): number => mean(results.map(({ metrics }) => valueOf(metrics)));
    return {
      totalRuns: results.length,
      best: { params: best.params, metrics: best.metrics },
      worst: { params: worst.params, metrics: worst.metrics },
      average: {
        winRate: averageOf(({ winRate }) => winRate),
        totalPnlPercent: averageOf(({ totalPnlPercent }) => totalPnlPercent),
        profitFactor: averageOf(({ profitFactor }) => profitFactor),
        sharpeRatio: averageOf(({ sharpeRatio }) => sharpeRatio ?? 0),
      },
    };
  }

  filterResults(results: OptimizationResult[], criteria: ResultCriteria): OptimizationResult[] {
    const { minWinRate = -Infinity, minProfitFactor = -Infinity, minSharpeRatio = -Infinity, maxDrawdownPercent = Infinity, minTrades = 0 } = criteria;
    return results.filter(({ metrics }) =>
      metrics.winRate >= minWinRate
      && metrics.profitFactor >= minProfitFactor
      && (metrics.sharpeRatio ?? 0) >= minSharpeRatio
      && metrics.maxDrawdownPercent <= maxDrawdownPercent
      && metrics.totalTrades >= minTrades);
  }
}
