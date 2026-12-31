import chalk from 'chalk';
import {
  ResultManager,
  type ComparedOptimization,
  type ComparedValidation,
  type SavedResult,
} from '../../services/backtesting/ResultManager';
import { exitWithFailure } from '../utils/failure';
import { BacktestLogger, LogLevel } from '../utils/logger';
import { validateFilePath, ValidationError } from '../utils/validators';

export interface CompareOptions {
  verbose: boolean;
}

type ComparedResult = ComparedValidation | ComparedOptimization;

const MIN_FILES = 2;

const isValidation = (result: ComparedResult): result is ComparedValidation => result.type === 'validation';
const isOptimization = (result: ComparedResult): result is ComparedOptimization => result.type === 'optimization';

const signed = (value: number): string => {
  const text = value.toFixed(2);
  if (value > 0) return chalk.green(`+${text}`);
  return value < 0 ? chalk.red(text) : chalk.gray(text);
};

const describeRun = ({ strategy, symbol, interval, period }: ComparedResult): string =>
  `${chalk.white(strategy.padEnd(10))} ${chalk.white(symbol.padEnd(10))} ${interval.padEnd(4)} ${chalk.gray(period)}`;

const describeValidation = (result: ComparedValidation): string =>
  `  ${describeRun(result)} ` +
  `${result.trades.toString().padStart(4)} trades ` +
  `WR=${result.winRate.toFixed(1)}% ` +
  `PF=${result.profitFactor.toFixed(2)} ` +
  `PnL=${signed(result.totalPnl)}% ` +
  `DD=${result.maxDrawdown.toFixed(2)}% ` +
  `Sharpe=${result.sharpeRatio.toFixed(2)}`;

const describeOptimization = (result: ComparedOptimization): string =>
  `  ${describeRun(result)} ` +
  `${result.combinations} combs ` +
  `bestWR=${result.bestWinRate.toFixed(1)}% ` +
  `bestPF=${result.bestProfitFactor.toFixed(2)} ` +
  `bestPnL=${signed(result.bestPnl)}% ` +
  `avgWR=${result.avgWinRate.toFixed(1)}% ` +
  `avgPnL=${signed(result.avgPnl)}%`;

const printRuns = (validations: ComparedValidation[], optimizations: ComparedOptimization[], all: ComparedResult[]): void => {
  if (optimizations.length === 0) {
    for (const result of validations) console.log(describeValidation(result));
    return;
  }
  if (validations.length === 0) {
    for (const result of optimizations) console.log(describeOptimization(result));
    return;
  }

  console.log(chalk.yellow.bold('! Mixed result types detected (validation + optimization)'));
  console.log(chalk.gray('Displaying simplified comparison:'));
  console.log('');
  for (const result of all) console.log(`  ${chalk.gray(result.type.padEnd(12))} ${describeRun(result)}`);
};

const printBest = <Result extends ComparedResult>(
  results: Result[],
  title: string,
  { score, format }: { score: (result: Result) => number; format: (value: number) => string },
): void => {
  const [best] = [...results].sort((a, b) => score(b) - score(a));
  if (!best) return;
  console.log(chalk.green(`✓ ${title}:`));
  console.log(chalk.gray(`  ${best.strategy} (${best.symbol} ${best.interval}): ${format(score(best))}`));
  console.log('');
};

const asPnl = (value: number): string => `${signed(value)}%`;
const asRatio = (value: number): string => value.toFixed(2);

const printBestPerformers = (validations: ComparedValidation[], optimizations: ComparedOptimization[]): void => {
  if (validations.length > 0) {
    console.log(chalk.cyan.bold('BEST VALIDATION RESULTS:'));
    console.log('');
    printBest(validations, 'Highest PnL', { score: ({ totalPnl }) => totalPnl, format: asPnl });
    printBest(validations, 'Highest Win Rate', { score: ({ winRate }) => winRate, format: (value) => `${value.toFixed(1)}%` });
    printBest(validations, 'Highest Profit Factor', { score: ({ profitFactor }) => profitFactor, format: asRatio });
    printBest(validations, 'Highest Sharpe Ratio', { score: ({ sharpeRatio }) => sharpeRatio, format: asRatio });
  }

  if (optimizations.length > 0) {
    console.log(chalk.cyan.bold('BEST OPTIMIZATION RESULTS:'));
    console.log('');
    printBest(optimizations, 'Highest Optimized PnL', { score: ({ bestPnl }) => bestPnl, format: asPnl });
    printBest(optimizations, 'Highest Average PnL', { score: ({ avgPnl }) => avgPnl, format: asPnl });
  }
};

const loadResults = async (files: string[], manager: ResultManager, logger: BacktestLogger): Promise<SavedResult[]> => {
  const results: SavedResult[] = [];
  for (const file of files) {
    try {
      results.push(await manager.load(file));
    } catch (error) {
      logger.warn(`Failed to load ${file}: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }
  return results;
};

export const compareCommand = async (files: string[], { verbose }: CompareOptions): Promise<void> => {
  const logger = new BacktestLogger(verbose ? LogLevel.VERBOSE : LogLevel.INFO);

  try {
    if (files.length === 0) throw new ValidationError('No result files specified. Usage: compare <file1> <file2> ...');
    if (files.length < MIN_FILES) throw new ValidationError('At least 2 result files are required for comparison');
    for (const file of files) await validateFilePath(file);

    logger.header('BACKTEST COMPARISON', { Files: files.length.toString() });

    const manager = new ResultManager();
    const results = await loadResults(files, manager, logger);
    if (results.length === 0) {
      logger.error('No valid results to compare');
      return;
    }

    const compared = manager.compareResults(results);
    const validations = compared.filter(isValidation);
    const optimizations = compared.filter(isOptimization);
    printRuns(validations, optimizations, compared);
    console.log('');
    printBestPerformers(validations, optimizations);
  } catch (error) {
    exitWithFailure(error, { action: 'Comparison', logger, verbose });
  }
};
