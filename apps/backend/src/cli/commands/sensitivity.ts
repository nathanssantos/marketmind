import type { BacktestConfig, TimeInterval } from '@marketmind/types';
import chalk from 'chalk';
import { BacktestEngine } from '../../services/backtesting/BacktestEngine';
import type { ParameterRange } from '../../services/backtesting/parameter-grid';
import {
  analyzeSensitivity,
  detectOverOptimization,
  findOptimalPlateau,
  type SensitivityAnalysis,
  type SensitivityMetric,
  type SensitivityResult,
} from '../../services/backtesting/parameter-sensitivity';
import { ResultManager } from '../../services/backtesting/ResultManager';
import { fetchHistoricalKlinesFromAPI } from '../../services/binance/binance-historical';
import { startSpinner } from '../utils/spinner';
import {
  validateDateRange,
  validateInterval,
  validateNumeric,
  validatePercentage,
  validateSymbol,
  ValidationError,
} from '../utils/validators';

export interface SensitivityOptions {
  strategy: string;
  symbol: string;
  interval: string;
  start: string;
  end: string;
  capital: string;
  param: string[];
  minConfidence?: string;
  maxPosition?: string;
  commission: string;
  useAlgorithmicLevels: boolean;
  withTrend: boolean;
  metric: string;
  verbose: boolean;
}

const METRICS: readonly SensitivityMetric[] = ['sharpeRatio', 'totalReturn', 'profitFactor', 'winRate'];
const MIN_VALUES_PER_PARAMETER = 3;
const MANY_COMBINATIONS = 100;
const ROBUST_SCORE = 80;
const ACCEPTABLE_SCORE = 60;

const LEVEL_COLORS = { LOW: 'green', MEDIUM: 'yellow', HIGH: 'magenta', CRITICAL: 'red' } as const;

const printTitle = (title: string): void => {
  console.log(chalk.cyan.bold(title));
  console.log('');
};

const parseMetric = (name: string): SensitivityMetric => {
  const metric = METRICS.find((known) => known === name);
  if (!metric) throw new ValidationError(`Invalid metric: ${name}. Must be one of: ${METRICS.join(', ')}`);
  return metric;
};

const parseRange = (param: string): ParameterRange => {
  const [name, list] = param.split('=');
  if (!name || !list) throw new ValidationError(`Invalid parameter format: ${param}. Expected format: name=val1,val2,val3`);

  const values = list.split(',').map(Number);
  const [first, second] = values;
  if (first === undefined || second === undefined || values.length < MIN_VALUES_PER_PARAMETER) {
    throw new ValidationError(`Parameter ${name} must have at least ${MIN_VALUES_PER_PARAMETER} values for sensitivity analysis`);
  }
  return { name, min: Math.min(...values), max: Math.max(...values), step: second - first };
};

const countRuns = (ranges: ParameterRange[]): number =>
  ranges.reduce((total, { min, max, step }) => total * (Math.floor((max - min) / step) + 1), 1);

const readOptions = (options: SensitivityOptions) => {
  const symbol = validateSymbol(options.symbol);
  const interval = validateInterval(options.interval);
  const { startDate, endDate } = validateDateRange(options.start, options.end);
  const config: BacktestConfig & { maxPositionSize: number } = {
    symbol,
    interval,
    startDate,
    endDate,
    initialCapital: validateNumeric(options.capital, 'Capital', 100, 1000000),
    maxPositionSize: validatePercentage(options.maxPosition ?? '', 'Max position'),
    commission: validatePercentage(options.commission, 'Commission') / 100,
    minConfidence: options.minConfidence ? validatePercentage(options.minConfidence, 'Min confidence', 0, 100) : undefined,
    setupTypes: [options.strategy],
    useAlgorithmicLevels: options.useAlgorithmicLevels,
    useTrendFilter: options.withTrend,
  };
  return { config, metric: parseMetric(options.metric), ranges: options.param.map(parseRange) };
};

const printConfiguration = (config: BacktestConfig, { strategy, metric, ranges }: { strategy: string; metric: SensitivityMetric; ranges: ParameterRange[] }): void => {
  const totalRuns = countRuns(ranges);
  const parameters = ranges.map(({ name, min, step, max }) => `${name}=[${min}:${step}:${max}]`).join(' ');
  console.log(chalk.gray('Configuration:'));
  console.log(chalk.gray(`  Strategy:        ${strategy.toUpperCase()}`));
  console.log(chalk.gray(`  Symbol:          ${config.symbol}`));
  console.log(chalk.gray(`  Interval:        ${config.interval}`));
  console.log(chalk.gray(`  Period:          ${config.startDate} -> ${config.endDate}`));
  console.log(chalk.gray(`  Capital:         $${config.initialCapital.toLocaleString()}`));
  console.log(chalk.gray(`  Parameters:      ${parameters}`));
  console.log(chalk.gray(`  Combinations:    ${totalRuns}`));
  console.log(chalk.gray(`  Metric:          ${metric}`));
  console.log('');

  if (totalRuns > MANY_COMBINATIONS) {
    console.log(chalk.yellow(`! Warning: Testing ${totalRuns} combinations may take a long time.`));
    console.log('');
  }
};

const printTestedValues = ({ results }: SensitivityAnalysis, metric: SensitivityMetric): void => {
  if (results.length === 0) return;
  console.log('');
  console.log(chalk.gray('  Detailed Results:'));
  for (const { parameterValue, metricValue, percentageChange } of results) {
    const isGain = percentageChange >= 0;
    const change = `${isGain ? '+' : ''}${(percentageChange * 100).toFixed(1)}%`;
    console.log(
      chalk.gray(`    value=${parameterValue.toFixed(2)} ${metric}=${metricValue.toFixed(3)} `) +
      (isGain ? chalk.green(change) : chalk.red(change)),
    );
  }
};

const printParameterAnalysis = (analysis: SensitivityAnalysis, metric: SensitivityMetric, verbose: boolean): void => {
  const { sensitivity, recommendedRange } = analysis;
  console.log(chalk.bold(`${analysis.parameterName}:`));
  console.log(chalk.gray(`  Sensitivity:       ${chalk[LEVEL_COLORS[sensitivity]](sensitivity)}`));
  console.log(chalk.gray(`  Max Deviation:     ${(analysis.maxDeviation * 100).toFixed(1)}%`));
  console.log(chalk.gray(`  Avg Deviation:     ${(analysis.avgDeviation * 100).toFixed(1)}%`));
  console.log(chalk.gray(`  Recommended Range: [${recommendedRange.min.toFixed(2)}, ${recommendedRange.max.toFixed(2)}]`));

  const { isOverOptimized, reason } = detectOverOptimization(analysis);
  console.log(isOverOptimized ? chalk.red(`  ! OVER-OPTIMIZED: ${reason}`) : chalk.green(`  ✓ ${reason}`));

  const plateau = findOptimalPlateau(analysis);
  if (plateau) {
    console.log(chalk.gray(`  Optimal Plateau:   [${plateau.start.toFixed(2)}, ${plateau.end.toFixed(2)}] (avg ${metric}: ${plateau.avgMetric.toFixed(2)})`));
  }
  if (verbose) printTestedValues(analysis, metric);
  console.log('');
};

const byScore = <Choice>(score: number, { robust, acceptable, weak }: { robust: Choice; acceptable: Choice; weak: Choice }): Choice => {
  if (score >= ROBUST_SCORE) return robust;
  return score >= ACCEPTABLE_SCORE ? acceptable : weak;
};

const printBestAndWorst = ({ bestParameters, worstParameters }: SensitivityResult): void => {
  printTitle('BEST VS WORST PARAMETERS:');
  for (const [name, best] of Object.entries(bestParameters)) {
    const worst = worstParameters[name]?.toFixed(2) ?? 'N/A';
    console.log(`  ${name.padEnd(20)} best=${chalk.green(best.toFixed(2))} worst=${chalk.red(worst)}`);
  }
  console.log('');
};

interface Reading {
  insights: string[];
  warnings: string[];
  recommendations: string[];
}

const readScore = (score: number): Reading => byScore<Reading>(score, {
  robust: { insights: ['Excellent overall robustness - strategy is not over-optimized'], warnings: [], recommendations: [] },
  acceptable: {
    insights: ['Good robustness - acceptable parameter stability'],
    warnings: [],
    recommendations: ['Consider testing with walk-forward analysis to confirm'],
  },
  weak: {
    insights: [],
    warnings: ['Low robustness score - strategy may be over-optimized'],
    recommendations: [
      'Review parameters with HIGH or CRITICAL sensitivity',
      'Consider wider parameter ranges or different parameters',
    ],
  },
});

const readResult = ({ robustnessScore, parameterAnalyses }: SensitivityResult): Reading => {
  const { insights, warnings, recommendations } = readScore(robustnessScore);
  const namesAt = (level: SensitivityAnalysis['sensitivity']): string[] =>
    parameterAnalyses.filter(({ sensitivity }) => sensitivity === level).map(({ parameterName }) => parameterName);
  const critical = namesAt('CRITICAL');
  const high = namesAt('HIGH');

  if (critical.length > 0) {
    warnings.push(`${critical.length} parameter(s) show CRITICAL sensitivity`);
    recommendations.push(`Avoid using these parameters: ${critical.join(', ')}`);
  } else if (high.length > 0) {
    warnings.push(`${high.length} parameter(s) show HIGH sensitivity`);
    recommendations.push(`Use caution with: ${high.join(', ')}`);
  }
  if (namesAt('LOW').length === parameterAnalyses.length) insights.push('All parameters show low sensitivity - excellent stability');
  return { insights, warnings, recommendations };
};

const printNotes = (title: string, notes: string[], color: 'green' | 'yellow' | 'cyan'): void => {
  if (notes.length === 0) return;
  console.log(chalk[color].bold(title));
  for (const note of notes) console.log(chalk[color](`  · ${note}`));
  console.log('');
};

const printInterpretation = (result: SensitivityResult): void => {
  printTitle('INTERPRETATION:');
  const { insights, warnings, recommendations } = readResult(result);
  printNotes('✓ INSIGHTS:', insights, 'green');
  printNotes('! WARNINGS:', warnings, 'yellow');
  printNotes('> RECOMMENDATIONS:', recommendations, 'cyan');

  console.log(chalk.bold('VERDICT:'));
  const verdict = byScore(result.robustnessScore, {
    robust: [chalk.green('  ✓ Strategy parameters are robust and production-ready')],
    acceptable: [
      chalk.yellow('  ! Strategy shows acceptable robustness but requires validation'),
      chalk.gray('    Run walk-forward analysis before live trading'),
    ],
    weak: [
      chalk.red('  ✗ Strategy is over-optimized and NOT recommended for live trading'),
      chalk.gray('    Re-optimize with different parameters or broader ranges'),
    ],
  });
  for (const line of verdict) console.log(line);
  console.log('');
};

const printResult = (result: SensitivityResult, metric: SensitivityMetric, verbose: boolean): void => {
  printTitle('PARAMETER SENSITIVITY ANALYSIS:');
  for (const analysis of result.parameterAnalyses) printParameterAnalysis(analysis, metric, verbose);
  console.log('');

  printTitle('OVERALL ASSESSMENT:');
  const scoreColor = byScore(result.robustnessScore, { robust: chalk.green, acceptable: chalk.yellow, weak: chalk.red });
  console.log(chalk.gray(`  Robustness Score: ${scoreColor.bold(result.robustnessScore.toFixed(1))} / 100`));
  console.log('');

  printBestAndWorst(result);
  printInterpretation(result);
};

const analyze = async (options: SensitivityOptions): Promise<void> => {
  const { config, metric, ranges } = readOptions(options);
  printConfiguration(config, { strategy: options.strategy, metric, ranges });

  const fetching = startSpinner('Fetching historical data from Binance...');
  const klines = await fetchHistoricalKlinesFromAPI(
    config.symbol,
    config.interval as TimeInterval,
    new Date(config.startDate),
    new Date(config.endDate),
  );
  fetching.succeed(chalk.green(`✓ Fetched ${klines.length.toLocaleString()} candles`));
  console.log('');

  const engine = new BacktestEngine();
  const totalRuns = countRuns(ranges);
  const analyzing = startSpinner(`Running ${totalRuns} backtests...`);
  const startTime = Date.now();
  const result = await analyzeSensitivity(
    { baseConfig: config, parametersToTest: ranges, metric },
    (runConfig) => engine.run(runConfig, klines),
  );
  const seconds = (Date.now() - startTime) / 1000;
  analyzing.succeed(chalk.green(`✓ Completed ${totalRuns} backtests in ${seconds.toFixed(1)}s (avg ${(seconds / totalRuns).toFixed(1)}s each)`));
  console.log('');

  printResult(result, metric, options.verbose);
  console.log('');

  const saving = startSpinner('Saving sensitivity analysis results...');
  const filepath = await new ResultManager().saveSensitivity(options.strategy, config.symbol, config.interval, result);
  saving.succeed(chalk.green(`✓ Results saved to: ${chalk.cyan(filepath)}`));
  console.log('');
};

export const sensitivityCommand = async (options: SensitivityOptions): Promise<void> => {
  console.log('');
  printTitle('--- PARAMETER SENSITIVITY ANALYSIS ---');
  try {
    await analyze(options);
  } catch (error) {
    console.error('');
    if (error instanceof ValidationError) {
      console.error(chalk.red('✗ Validation Error:'), error.message);
    } else if (error instanceof Error) {
      console.error(chalk.red('✗ Error:'), error.message);
      if (options.verbose) console.error(chalk.gray(error.stack));
    }
    process.exit(1);
  }
};
