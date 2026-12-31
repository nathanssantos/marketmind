import type { BacktestConfig, BacktestMetrics } from '@marketmind/types';
import chalk from 'chalk';
import type { ParameterRange } from '../../services/backtesting/parameter-grid';
import { ResultManager } from '../../services/backtesting/ResultManager';
import {
  createWindows,
  DEGRADATION_THRESHOLD,
  optimizeWindow,
  summarizeWindows,
  testWindow,
  type OptimizationResult,
  type WalkForwardConfig,
  type WalkForwardMetrics,
  type WalkForwardSummary,
  type WalkForwardWindow,
} from '../../services/backtesting/walk-forward';
import { fetchCandles, readBacktestConfig, saveWithSpinner, type BacktestOptions } from '../utils/backtest-options';
import { exitWithFailure } from '../utils/failure';
import { BacktestLogger, LogLevel } from '../utils/logger';
import { describeRanges, parameterNameOf, parseParameterRange } from '../utils/parameter-ranges';
import { startProgressBar } from '../utils/progress-bar';
import { firstMet, printLines, printTitle } from '../utils/report';
import { startSpinner } from '../utils/spinner';
import { validateStrategy } from '../utils/strategies';
import { ValidationError } from '../utils/validators';

export interface WalkForwardOptions extends BacktestOptions {
  param: string[];
  trainingMonths: string;
  testingMonths: string;
  stepMonths: string;
}

const MIN_WINDOWS = 3;
const EXCELLENT_DEGRADATION = 0.15;
const RELIABLE_TRADES = 30;
const USABLE_TRADES = 20;

const readMonths = (value: string, label: string, max: number): number => {
  const months = parseInt(value, 10);
  if (!(months >= 1 && months <= max)) throw new ValidationError(`${label} must be between 1 and ${max} months`);
  return months;
};

const readWindowConfig = (options: WalkForwardOptions): WalkForwardConfig => ({
  trainingWindowMonths: readMonths(options.trainingMonths, 'Training window', 24),
  testingWindowMonths: readMonths(options.testingMonths, 'Testing window', 12),
  stepMonths: readMonths(options.stepMonths, 'Step', 12),
  minWindowCount: MIN_WINDOWS,
});

const percentOf = (share: number, digits: number): string => `${(share * 100).toFixed(digits)}%`;

const dayOf = (timestamp: number): string => new Date(timestamp).toISOString().slice(0, 10);

const printWindows = (windows: WalkForwardWindow[]): void => {
  console.log(chalk.cyan.bold('WINDOWS:'));
  for (const { windowIndex, trainingStart, trainingEnd, testingStart, testingEnd, trainingKlines, testingKlines } of windows) {
    console.log(chalk.gray(`  Window ${windowIndex + 1}:`));
    console.log(chalk.gray(`    Training: ${dayOf(trainingStart)} → ${dayOf(trainingEnd)} (${trainingKlines.length} candles)`));
    console.log(chalk.gray(`    Testing:  ${dayOf(testingStart)} → ${dayOf(testingEnd)} (${testingKlines.length} candles)`));
  }
  console.log('');
};

const createWindowsWithSpinner = (...[klines, config]: Required<Parameters<typeof createWindows>>): WalkForwardWindow[] => {
  const spinner = startSpinner('Creating walk-forward windows...');
  try {
    const windows = createWindows(klines, config);
    spinner.succeed(chalk.green(`Created ${windows.length} walk-forward windows`));
    console.log('');
    return windows;
  } catch (error) {
    spinner.fail(chalk.red(error instanceof Error ? error.message : String(error)));
    throw error;
  }
};

const runWindows = async (windows: WalkForwardWindow[], config: BacktestConfig, ranges: ParameterRange[]): Promise<void> => {
  const progress = startProgressBar(windows.length, { label: 'Progress', counter: 'Window {value}/{total}' });
  for (const [index, window] of windows.entries()) {
    window.optimizationResult = await optimizeWindow(window, config, ranges);
    window.testResult = await testWindow(window, config, window.optimizationResult.parameters);
    progress.update(index + 1);
  }
  progress.stop();
};

const NO_OPTIMIZATION: OptimizationResult = { parameters: {}, score: 0, sharpeRatio: 0, profitFactor: 0, maxDrawdown: 0 };

const outOfSampleOf = ({ testResult }: WalkForwardWindow) => {
  const metrics: Partial<BacktestMetrics> = testResult?.metrics ?? {};
  const { winRate = 0, profitFactor = 0, sharpeRatio = 0, maxDrawdownPercent = 0, totalPnlPercent = 0 } = metrics;
  return { totalTrades: testResult?.trades.length ?? 0, winRate, profitFactor, sharpeRatio, maxDrawdown: maxDrawdownPercent / 100, totalPnlPercent };
};

const printWindowResults = (windows: WalkForwardWindow[]): void => {
  printTitle('WINDOW RESULTS:');
  for (const window of windows) {
    const inSample = window.optimizationResult ?? NO_OPTIMIZATION;
    const outOfSample = outOfSampleOf(window);
    printLines(`Window ${window.windowIndex + 1}:`, [
      '  In-Sample (Training):',
      `    Best Params: ${JSON.stringify(inSample.parameters)}`,
      `    Sharpe Ratio: ${inSample.sharpeRatio.toFixed(2)}`,
      `    Profit Factor: ${inSample.profitFactor.toFixed(2)}`,
      `    Max Drawdown: ${percentOf(inSample.maxDrawdown, 2)}`,
      '  Out-of-Sample (Testing):',
      `    Trades: ${outOfSample.totalTrades}`,
      `    Win Rate: ${outOfSample.winRate.toFixed(1)}%`,
      `    Profit Factor: ${outOfSample.profitFactor.toFixed(2)}`,
      `    Sharpe Ratio: ${outOfSample.sharpeRatio.toFixed(2)}`,
      `    Total PnL: ${outOfSample.totalPnlPercent.toFixed(2)}%`,
      `    Max Drawdown: ${percentOf(outOfSample.maxDrawdown, 2)}`,
    ]);
  }
};

const printMetrics = ({ aggregatedMetrics: metrics, degradation, isRobust }: WalkForwardSummary): void => {
  printTitle('AGGREGATED METRICS:');
  printLines('Performance:', [
    `  Total Trades: ${metrics.totalTrades}`,
    `  Overall Win Rate: ${percentOf(metrics.overallWinRate, 1)}`,
    `  Overall Profit Factor: ${metrics.overallProfitFactor.toFixed(2)}`,
    `  Overall Max Drawdown: ${percentOf(metrics.overallMaxDrawdown, 2)}`,
  ]);
  printLines('Sharpe Ratio Analysis:', [
    `  Avg In-Sample Sharpe: ${metrics.avgInSampleSharpe.toFixed(2)}`,
    `  Avg Out-of-Sample Sharpe: ${metrics.avgOutOfSampleSharpe.toFixed(2)}`,
    `  Degradation: ${percentOf(degradation, 1)}`,
  ]);

  const threshold = percentOf(DEGRADATION_THRESHOLD, 0);
  const color = isRobust ? chalk.green : chalk.red;
  console.log(chalk.white.bold('Robustness Assessment:'));
  console.log(color(`  Degradation: ${percentOf(degradation, 1)} (threshold: ${threshold})`));
  console.log(color.bold(isRobust ? '  ✓ Strategy is ROBUST' : '  ✗ Strategy is NOT ROBUST'));
  console.log(chalk.gray(isRobust
    ? `    Performance degradation is acceptable (<${threshold})`
    : `    Performance degradation exceeds threshold (>${threshold})`));
  console.log('');
};

const insightsOn = ({ overallWinRate, overallProfitFactor, totalTrades }: WalkForwardMetrics, degradation: number): string[] => [
  firstMet([
    [degradation < EXCELLENT_DEGRADATION, '✓ Excellent stability - minimal performance degradation'],
    [degradation < DEGRADATION_THRESHOLD, '! Acceptable stability - moderate performance degradation'],
  ], '✗ Poor stability - significant overfitting detected'),
  firstMet([
    [overallWinRate >= 0.55, '✓ Strong win rate across all periods'],
    [overallWinRate >= 0.45, '! Moderate win rate - consider position sizing optimization'],
  ], '✗ Low win rate - strategy may not be viable'),
  firstMet([
    [overallProfitFactor >= 2, '✓ Excellent profit factor'],
    [overallProfitFactor >= 1.5, '! Acceptable profit factor'],
  ], '✗ Poor profit factor - risk/reward needs improvement'),
  totalTrades >= RELIABLE_TRADES
    ? '✓ Sufficient trade sample for statistical validity'
    : '! Limited trades - results may lack statistical significance',
];

const recommendationFor = ({ aggregatedMetrics, degradation, isRobust }: WalkForwardSummary): string[] => {
  const { overallWinRate, overallProfitFactor, totalTrades } = aggregatedMetrics;
  const isExcellent = degradation < EXCELLENT_DEGRADATION && overallWinRate >= 0.55 && overallProfitFactor >= 2 && totalTrades >= RELIABLE_TRADES;
  const isGood = degradation < DEGRADATION_THRESHOLD && overallWinRate >= 0.45 && overallProfitFactor >= 1.5 && totalTrades >= USABLE_TRADES;
  return firstMet([
    [isExcellent, [
      chalk.green.bold('✓ EXCELLENT RESULTS'),
      'Strategy shows strong robustness and consistent performance.',
      'Ready for live trading with proper risk management.',
    ]],
    [isGood, [
      chalk.green.bold('✓ GOOD RESULTS'),
      'Strategy shows acceptable robustness.',
      'Consider additional validation on recent out-of-sample data.',
    ]],
    [isRobust, [
      chalk.yellow.bold('! MARGINAL RESULTS'),
      'Strategy is robust but performance metrics need improvement.',
      'Continue parameter optimization or try different strategy.',
    ]],
  ], [
    chalk.red.bold('✗ POOR RESULTS'),
    'Strategy shows signs of overfitting.',
    'Not recommended for live trading. Try different parameters or strategy.',
  ]);
};

const printInterpretation = (summary: WalkForwardSummary): void => {
  printTitle('INTERPRETATION:');
  for (const insight of insightsOn(summary.aggregatedMetrics, summary.degradation)) console.log(chalk.gray(`  ${insight}`));
  console.log('');
  printTitle('RECOMMENDATION:');
  for (const line of recommendationFor(summary)) console.log(chalk.white(line));
  console.log('');
};

const periodOf = (start: number, end: number) => ({ start: new Date(start).toISOString(), end: new Date(end).toISOString() });

const toSavedWindow = (window: WalkForwardWindow) => ({
  windowIndex: window.windowIndex,
  trainingPeriod: periodOf(window.trainingStart, window.trainingEnd),
  testingPeriod: periodOf(window.testingStart, window.testingEnd),
  optimizedParams: window.optimizationResult?.parameters,
  inSampleMetrics: {
    sharpeRatio: window.optimizationResult?.sharpeRatio,
    profitFactor: window.optimizationResult?.profitFactor,
    maxDrawdown: window.optimizationResult?.maxDrawdown,
  },
  outOfSampleMetrics: outOfSampleOf(window),
});

const analyze = async (options: WalkForwardOptions, logger: BacktestLogger): Promise<void> => {
  const { strategy, verbose } = options;
  await validateStrategy(strategy, options.param.map(parameterNameOf));
  const config = readBacktestConfig(options);
  const wfConfig = readWindowConfig(options);
  const ranges = options.param.map((param) => parseParameterRange(param, { minValues: 2, analysis: 'walk-forward analysis' }));
  const { symbol, interval } = config;
  logger.header(`WALK-FORWARD ANALYSIS - ${strategy.toUpperCase()}`, {
    'Symbol': symbol,
    'Interval': interval,
    'Period': `${config.startDate} → ${config.endDate}`,
    'Training Window': `${wfConfig.trainingWindowMonths} months`,
    'Testing Window': `${wfConfig.testingWindowMonths} months`,
    'Step': `${wfConfig.stepMonths} months`,
    'Parameters': describeRanges(ranges),
  });

  const windows = createWindowsWithSpinner(await fetchCandles(config), wfConfig);
  if (verbose) printWindows(windows);

  console.log(chalk.cyan('Running walk-forward analysis...'));
  console.log('');
  const startTime = Date.now();
  await runWindows(windows, config, ranges);
  console.log('');
  logger.success(`Completed walk-forward analysis in ${((Date.now() - startTime) / 1000).toFixed(1)}s`);
  console.log('');

  const summary = summarizeWindows(windows);
  if (verbose) printWindowResults(windows);
  printMetrics(summary);
  printInterpretation(summary);
  console.log('');

  await saveWithSpinner('walk-forward results', () => new ResultManager().saveWalkForward(strategy, symbol, interval, {
    type: 'walkforward',
    strategy,
    symbol,
    interval,
    config,
    wfConfig,
    windows: windows.map(toSavedWindow),
    ...summary,
    timestamp: new Date().toISOString(),
  }));
};

export const walkforwardCommand = async (options: WalkForwardOptions): Promise<void> => {
  const logger = new BacktestLogger(options.verbose ? LogLevel.VERBOSE : LogLevel.INFO);
  try {
    await analyze(options, logger);
  } catch (error) {
    exitWithFailure(error, { action: 'Walk-forward analysis', logger, verbose: options.verbose });
  }
};
