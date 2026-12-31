import type { BacktestConfig, BacktestMetrics, Kline } from '@marketmind/types';
import chalk from 'chalk';
import { BacktestOptimizer, type OptimizationConfig, type OptimizationResult, type OptimizationStatistics } from '../../services/backtesting/BacktestOptimizer';
import { countCombinations, parseNumberList, validateGrid, type ParameterGrid } from '../../services/backtesting/parameter-grid';
import { ResultManager } from '../../services/backtesting/ResultManager';
import { fetchCandles, readBacktestConfig, saveWithSpinner, type BacktestOptions } from '../utils/backtest-options';
import { exitWithFailure } from '../utils/failure';
import { BacktestLogger, LogLevel } from '../utils/logger';
import { startProgressBar } from '../utils/progress-bar';
import { firstMet, printLines, printTitle } from '../utils/report';
import { validateStrategy } from '../utils/strategies';
import {
  validateGridSearchSize,
  validateNumeric,
  validateParallelWorkers,
  validateParameterGrid,
  validatePercentage,
  ValidationError,
} from '../utils/validators';

export interface OptimizeOptions extends BacktestOptions {
  param: string[];
  preset?: string;
  sortBy: string;
  top: string;
  parallel: string;
  minWinRate?: string;
  minProfitFactor?: string;
}

const SORTABLE_METRICS: readonly (keyof BacktestMetrics)[] = [
  'totalPnlPercent',
  'totalPnl',
  'winRate',
  'profitFactor',
  'sharpeRatio',
  'maxDrawdownPercent',
  'maxDrawdown',
  'totalTrades',
  'avgPnlPercent',
];

const OPTIMIZATION_PRESETS: Record<string, ParameterGrid> = {
  conservative: { positionSizePercent: [10, 20, 30], maxConcurrentPositions: [3, 5], maxTotalExposure: [30, 50] },
  balanced: { positionSizePercent: [30, 50, 70], maxConcurrentPositions: [1, 2, 3], maxTotalExposure: [50, 70] },
  aggressive: { positionSizePercent: [60, 80, 100], maxConcurrentPositions: [1, 2], maxTotalExposure: [70, 90] },
  trendfollowing: { positionSizePercent: [70, 80, 90], maxConcurrentPositions: [1], maxTotalExposure: [80, 90] },
};

const NO_AVERAGE = { winRate: 0, totalPnlPercent: 0, profitFactor: 0, sharpeRatio: 0 };

const readPreset = (preset: string | undefined, logger: BacktestLogger): ParameterGrid => {
  if (!preset) return {};
  const name = preset.toLowerCase();
  const grid = OPTIMIZATION_PRESETS[name];
  if (!grid) throw new ValidationError(`Preset: "${preset}" is not valid. Use: ${Object.keys(OPTIMIZATION_PRESETS).join(', ')}`);
  logger.info(`Using optimization preset: ${name}`);
  return grid;
};

const readParameterGrid = ({ preset, param }: OptimizeOptions, logger: BacktestLogger): ParameterGrid => {
  if (!preset && param.length === 0) throw new ValidationError('Parameters: Either --preset or --param is required');
  if (param.length > 0) {
    validateParameterGrid(param);
    validateGridSearchSize(param);
  }

  const grid = { ...readPreset(preset, logger) };
  for (const text of param) {
    const [name, values] = text.split('=');
    if (name && values) grid[name] = parseNumberList(values);
  }
  validateGrid(grid);
  return grid;
};

const readSortBy = (name: string): keyof BacktestMetrics => {
  const metric = SORTABLE_METRICS.find((known) => known === name);
  if (!metric) throw new ValidationError(`Invalid metric: ${name}. Must be one of: ${SORTABLE_METRICS.join(', ')}`);
  return metric;
};

const runGrid = async (
  optimizer: BacktestOptimizer,
  config: Pick<OptimizationConfig, 'baseConfig' | 'parameterGrid' | 'parallelWorkers' | 'sortBy'>,
  { klines, logger }: { klines: Kline[]; logger: BacktestLogger },
): Promise<OptimizationResult[]> => {
  const combinations = countCombinations(config.parameterGrid);
  const progress = startProgressBar(combinations, { label: 'Running backtests', counter: '{value}/{total}' });
  const startTime = Date.now();
  const results = await optimizer.optimize({ ...config, onProgress: (current) => { progress.update(current); } }, klines);
  progress.stop();

  const seconds = (Date.now() - startTime) / 1000;
  console.log('');
  logger.success(`Completed ${results.length} backtests in ${seconds.toFixed(1)}s (avg ${(seconds / combinations).toFixed(1)}s/backtest)`);
  console.log('');
  return results;
};

const applyCriteria = (
  results: OptimizationResult[],
  { minWinRate, minProfitFactor }: OptimizeOptions,
  { optimizer, logger }: { optimizer: BacktestOptimizer; logger: BacktestLogger },
): OptimizationResult[] => {
  const accepted = optimizer.filterResults(results, {
    minWinRate: minWinRate === undefined ? undefined : validatePercentage(minWinRate, 'Min win rate'),
    minProfitFactor: minProfitFactor === undefined ? undefined : validateNumeric(minProfitFactor, 'Min profit factor', 0),
  });
  if (accepted.length < results.length) {
    logger.info(`Filtered to ${accepted.length}/${results.length} results meeting criteria`);
    console.log('');
  }
  return accepted;
};

const printStatistics = ({ totalRuns, average }: OptimizationStatistics): void => {
  console.log(chalk.cyan.bold('STATISTICS:'));
  console.log(chalk.gray(`  Total runs: ${totalRuns}`));
  console.log(chalk.gray(`  Avg win rate: ${average.winRate.toFixed(1)}%`));
  console.log(chalk.gray(`  Avg PnL: ${average.totalPnlPercent.toFixed(2)}%`));
  console.log(chalk.gray(`  Avg profit factor: ${average.profitFactor.toFixed(2)}`));
  console.log(chalk.gray(`  Avg Sharpe ratio: ${average.sharpeRatio.toFixed(2)}`));
  console.log('');
};

const recommendationFor = ({ winRate, profitFactor, sharpeRatio = 0, maxDrawdownPercent, totalPnlPercent }: BacktestMetrics): string => {
  const isExcellent = winRate >= 60 && profitFactor >= 2 && sharpeRatio >= 1.5 && maxDrawdownPercent < 15 && totalPnlPercent > 20;
  const isGood = winRate >= 50 && profitFactor >= 1.5 && sharpeRatio >= 1 && maxDrawdownPercent < 25 && totalPnlPercent > 10;
  const approved = chalk.green.bold('✓ RECOMMENDATION: ');
  return firstMet([
    [isExcellent, approved + chalk.white('Excellent results! Ready for live trading with proper risk management.')],
    [isGood, approved + chalk.white('Good results! Consider further validation on recent data.')],
  ], chalk.yellow.bold('! RECOMMENDATION: ') + chalk.white('Marginal results. Continue optimization or try different strategy.'));
};

const printBest = ({ params, metrics }: OptimizationResult): void => {
  printTitle('BEST CONFIGURATION:');
  printLines('Parameters:', Object.entries(params).map(([name, value]) => `  ${name}: ${value}`));
  printLines('Metrics:', [
    `  Win Rate: ${metrics.winRate.toFixed(1)}%`,
    `  Profit Factor: ${metrics.profitFactor.toFixed(2)}`,
    `  Total PnL: ${metrics.totalPnlPercent.toFixed(2)}%`,
    `  Sharpe Ratio: ${(metrics.sharpeRatio ?? 0).toFixed(2)}`,
    `  Max Drawdown: ${metrics.maxDrawdownPercent.toFixed(2)}%`,
    `  Total Trades: ${metrics.totalTrades}`,
  ]);
  console.log(recommendationFor(metrics));
  console.log('');
};

const printHeader = (logger: BacktestLogger, strategy: string, config: BacktestConfig, { grid, workers }: { grid: ParameterGrid; workers: number }): void => {
  logger.header(`BACKTEST OPTIMIZATION - ${strategy.toUpperCase()}`, {
    'Symbol': config.symbol,
    'Interval': config.interval,
    'Period': `${config.startDate} → ${config.endDate}`,
    'Parameters': Object.entries(grid).map(([name, values]) => `${name}=[${values.join(',')}]`).join(' '),
    'Combinations': countCombinations(grid).toString(),
    'Parallel Workers': workers.toString(),
  });
};

const optimize = async (options: OptimizeOptions, logger: BacktestLogger): Promise<void> => {
  const { strategy } = options;
  await validateStrategy(strategy);
  const baseConfig = readBacktestConfig(options);
  const parameterGrid = readParameterGrid(options, logger);
  await validateStrategy(strategy, Object.keys(parameterGrid));
  const sortBy = readSortBy(options.sortBy);
  const parallelWorkers = validateParallelWorkers(options.parallel);
  const top = validateNumeric(options.top, 'Top N', 1, 100);
  printHeader(logger, strategy, baseConfig, { grid: parameterGrid, workers: parallelWorkers });

  const optimizer = new BacktestOptimizer();
  const klines = await fetchCandles(baseConfig);
  const results = await runGrid(optimizer, { baseConfig, parameterGrid, parallelWorkers, sortBy }, { klines, logger });
  const accepted = applyCriteria(results, options, { optimizer, logger });
  const [best] = accepted;
  if (!best) {
    logger.warn('No results meet the specified criteria');
    return;
  }

  const topResults = accepted.slice(0, top).map(({ params, metrics }) => ({ params, metrics }));
  logger.optimizationResults(topResults, top);
  const statistics = optimizer.getStatistics(accepted);
  if (statistics) printStatistics(statistics);
  printBest(best);
  console.log('');

  await saveWithSpinner('optimization results', () => new ResultManager().saveOptimization(
    strategy,
    baseConfig.symbol,
    baseConfig.interval,
    baseConfig,
    topResults,
    statistics ?? { average: NO_AVERAGE },
  ));
};

export const optimizeCommand = async (options: OptimizeOptions): Promise<void> => {
  const logger = new BacktestLogger(options.verbose ? LogLevel.VERBOSE : LogLevel.INFO);
  try {
    await optimize(options, logger);
  } catch (error) {
    exitWithFailure(error, { action: 'Optimization', logger, verbose: options.verbose });
  }
};
