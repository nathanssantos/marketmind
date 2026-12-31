import type { BacktestConfig, BacktestResult, Kline } from '@marketmind/types';
import chalk from 'chalk';
import { BacktestEngine } from '../../services/backtesting/BacktestEngine';
import { simulateMonteCarlo, type MonteCarloConfig, type MonteCarloResult, type SimulationRun } from '../../services/backtesting/monte-carlo';
import { ResultManager } from '../../services/backtesting/ResultManager';
import { fetchCandles, readBacktestConfig, saveWithSpinner, type BacktestOptions } from '../utils/backtest-options';
import { exitWithFailure } from '../utils/failure';
import { BacktestLogger, LogLevel } from '../utils/logger';
import { firstMet, printTitle } from '../utils/report';
import { startSpinner } from '../utils/spinner';
import { validateStrategy } from '../utils/strategies';
import { ValidationError } from '../utils/validators';

export interface MonteCarloOptions extends BacktestOptions {
  simulations: string;
  confidenceLevel: string;
}

const MIN_TRADES = 10;
const SIMULATIONS = { min: 100, max: 100_000 };
const CONFIDENCE = { min: 0.8, max: 0.99 };

const readSimulationConfig = ({ simulations, confidenceLevel: level }: MonteCarloOptions): MonteCarloConfig => {
  const numSimulations = parseInt(simulations, 10);
  const confidenceLevel = parseFloat(level);
  if (!(numSimulations >= SIMULATIONS.min && numSimulations <= SIMULATIONS.max)) {
    throw new ValidationError('Number of simulations must be between 100 and 100,000');
  }
  if (!(confidenceLevel >= CONFIDENCE.min && confidenceLevel <= CONFIDENCE.max)) {
    throw new ValidationError(`Confidence level must be between ${CONFIDENCE.min} and ${CONFIDENCE.max}`);
  }
  return { numSimulations, confidenceLevel };
};

const money = (value: number): string => `$${value.toFixed(2)}`;
const percentOf = (share: number, digits = 2): string => `${(share * 100).toFixed(digits)}%`;

const printGroup = (title: string, lines: string[], paint = chalk.white.bold): void => {
  console.log(paint(`  ${title}:`));
  for (const line of lines) console.log(chalk.gray(`    ${line}`));
  console.log('');
};

const printBacktest = ({ trades, metrics }: BacktestResult): void => {
  printTitle('ORIGINAL BACKTEST:');
  console.log(chalk.white(`  Total Trades: ${trades.length}`));
  console.log(chalk.white(`  Win Rate: ${metrics.winRate.toFixed(1)}%`));
  console.log(chalk.white(`  Profit Factor: ${metrics.profitFactor.toFixed(2)}`));
  console.log(chalk.white(`  Sharpe Ratio: ${(metrics.sharpeRatio ?? 0).toFixed(2)}`));
  console.log(chalk.white(`  Max Drawdown: ${metrics.maxDrawdownPercent.toFixed(2)}%`));
  console.log(chalk.white(`  Total Return: ${metrics.totalPnlPercent.toFixed(2)}%`));
  console.log('');
};

const printStatistics = ({ statistics }: MonteCarloResult): void => {
  printTitle('MONTE CARLO STATISTICS:');
  printGroup('Final Equity', [
    `Mean: ${money(statistics.meanFinalEquity)}`,
    `Median: ${money(statistics.medianFinalEquity)}`,
    `Std Dev: ${money(statistics.stdDevFinalEquity)}`,
  ]);
  printGroup('Total Return', [`Mean: ${percentOf(statistics.meanTotalReturn)}`, `Median: ${percentOf(statistics.medianTotalReturn)}`]);
  printGroup('Max Drawdown', [`Mean: ${percentOf(statistics.meanMaxDrawdown)}`, `Median: ${percentOf(statistics.medianMaxDrawdown)}`]);
  printGroup('Sharpe Ratio', [`Mean: ${statistics.meanSharpeRatio.toFixed(2)}`, `Median: ${statistics.medianSharpeRatio.toFixed(2)}`]);
};

const printConfidenceIntervals = ({ confidenceIntervals: { finalEquity, totalReturn, maxDrawdown } }: MonteCarloResult, level: number): void => {
  printTitle(`${percentOf(level, 0)} CONFIDENCE INTERVALS:`);
  printGroup('Final Equity', [`Lower: ${money(finalEquity.lower)}`, `Upper: ${money(finalEquity.upper)}`]);
  printGroup('Total Return', [`Lower: ${percentOf(totalReturn.lower)}`, `Upper: ${percentOf(totalReturn.upper)}`]);
  printGroup('Max Drawdown', [`Lower: ${percentOf(maxDrawdown.lower)}`, `Upper: ${percentOf(maxDrawdown.upper)}`]);
};

const printProbabilities = ({ probabilities }: MonteCarloResult): void => {
  const { profitableProbability } = probabilities;
  const profitColor = firstMet([[profitableProbability >= 0.7, chalk.green], [profitableProbability >= 0.5, chalk.yellow]], chalk.red);
  printTitle('PROBABILITIES:');
  console.log(profitColor(`  Profitable: ${percentOf(profitableProbability, 1)}`));
  console.log('');
  printGroup('Return exceeds', [
    `10%: ${percentOf(probabilities.returnExceeds10Percent, 1)}`,
    `20%: ${percentOf(probabilities.returnExceeds20Percent, 1)}`,
    `50%: ${percentOf(probabilities.returnExceeds50Percent, 1)}`,
  ], chalk.white);
  printGroup('Drawdown exceeds', [
    `10%: ${percentOf(probabilities.drawdownExceeds10Percent, 1)}`,
    `20%: ${percentOf(probabilities.drawdownExceeds20Percent, 1)}`,
    `30%: ${percentOf(probabilities.drawdownExceeds30Percent, 1)}`,
  ], chalk.white);
};

const describeCase = ({ finalEquity, totalReturn, maxDrawdown }: SimulationRun): string[] => [
  `Final Equity: ${money(finalEquity)}`,
  `Total Return: ${percentOf(totalReturn)}`,
  `Max Drawdown: ${percentOf(maxDrawdown)}`,
];

const printScenarios = ({ worstCase, medianCase, bestCase }: MonteCarloResult): void => {
  printTitle('SCENARIOS:');
  printGroup('Worst Case (5th percentile)', describeCase(worstCase), chalk.red.bold);
  printGroup('Median Case (50th percentile)', describeCase(medianCase));
  printGroup('Best Case (95th percentile)', describeCase(bestCase), chalk.green.bold);
};

const riskOf = ({ probabilities, confidenceIntervals: { totalReturn }, worstCase }: MonteCarloResult) => ({
  profit: probabilities.profitableProbability,
  returnSpread: Math.abs(totalReturn.upper - totalReturn.lower),
  deepDrawdown: probabilities.drawdownExceeds20Percent,
  worstReturn: worstCase.totalReturn,
});

const insightsOn = ({ profit, returnSpread, deepDrawdown, worstReturn }: ReturnType<typeof riskOf>): string[] => [
  firstMet([
    [profit >= 0.7, '✓ High probability of profitability (>70%)'],
    [profit >= 0.5, '! Moderate probability of profitability (50-70%)'],
  ], '✗ Low probability of profitability (<50%)'),
  firstMet([
    [returnSpread < 0.2, '✓ Consistent returns across simulations'],
    [returnSpread < 0.5, '! Moderate variability in returns'],
  ], '✗ High variability in returns - risky strategy'),
  firstMet([
    [deepDrawdown < 0.1, '✓ Low risk of significant drawdowns'],
    [deepDrawdown < 0.3, '! Moderate drawdown risk'],
  ], '✗ High risk of significant drawdowns (>20%)'),
  firstMet([
    [worstReturn > -0.1, '✓ Worst case is manageable (<10% loss)'],
    [worstReturn > -0.2, '! Worst case shows moderate losses (10-20%)'],
  ], '✗ Worst case shows significant losses (>20%)'),
];

const recommendationFor = ({ profit, returnSpread, deepDrawdown, worstReturn }: ReturnType<typeof riskOf>): string[] => firstMet([
  [profit >= 0.7 && returnSpread < 0.3 && deepDrawdown < 0.2 && worstReturn > -0.15, [
    chalk.green.bold('✓ EXCELLENT STATISTICAL PROPERTIES'),
    'Strategy shows strong statistical edge with acceptable risk.',
    'Monte Carlo confirms robustness. Ready for live trading.',
  ]],
  [profit >= 0.6 && returnSpread < 0.5 && deepDrawdown < 0.3 && worstReturn > -0.25, [
    chalk.green.bold('✓ GOOD STATISTICAL PROPERTIES'),
    'Strategy shows positive statistical edge.',
    'Consider reducing position size or improving risk management.',
  ]],
], [
  chalk.yellow.bold('! MARGINAL STATISTICAL PROPERTIES'),
  'Strategy shows high variability and risk.',
  'Not recommended without further optimization or risk reduction.',
]);

const printInterpretation = (result: MonteCarloResult): void => {
  const risk = riskOf(result);
  printTitle('INTERPRETATION:');
  for (const insight of insightsOn(risk)) console.log(chalk.gray(`  ${insight}`));
  console.log('');
  printTitle('RECOMMENDATION:');
  for (const line of recommendationFor(risk)) console.log(chalk.white(line));
  console.log('');
};

const runBacktest = async (config: BacktestConfig, klines: Kline[]): Promise<BacktestResult> => {
  const spinner = startSpinner('Running initial backtest...');
  const result = await new BacktestEngine().run(config, klines);
  if (result.status === 'FAILED') {
    spinner.fail(chalk.red('Backtest failed'));
    throw new Error('Initial backtest failed');
  }
  spinner.succeed(chalk.green(`Backtest completed: ${result.trades.length} trades`));
  console.log('');
  if (result.trades.length < MIN_TRADES) {
    throw new ValidationError(`Insufficient trades for Monte Carlo simulation (minimum ${MIN_TRADES} required)`);
  }
  return result;
};

const simulate = ({ trades }: BacktestResult, capital: number, config: MonteCarloConfig): MonteCarloResult => {
  const count = config.numSimulations.toLocaleString();
  const spinner = startSpinner(`Running ${count} Monte Carlo simulations...`);
  const startTime = Date.now();
  const result = simulateMonteCarlo(trades, capital, config);
  spinner.succeed(chalk.green(`Completed ${count} simulations in ${((Date.now() - startTime) / 1000).toFixed(1)}s`));
  console.log('');
  return result;
};

const toSavedCase = ({ finalEquity, maxDrawdown, sharpeRatio, totalReturn }: SimulationRun) => ({
  finalEquity,
  maxDrawdown: maxDrawdown * 100,
  sharpeRatio,
  totalReturn: totalReturn * 100,
});

const analyze = async (options: MonteCarloOptions, logger: BacktestLogger): Promise<void> => {
  const { strategy } = options;
  await validateStrategy(strategy);
  const config = readBacktestConfig(options);
  const monteCarloConfig = readSimulationConfig(options);
  const { symbol, interval } = config;
  logger.header(`MONTE CARLO SIMULATION - ${strategy.toUpperCase()}`, {
    'Symbol': symbol,
    'Interval': interval,
    'Period': `${config.startDate} → ${config.endDate}`,
    'Simulations': monteCarloConfig.numSimulations.toLocaleString(),
    'Confidence Level': percentOf(monteCarloConfig.confidenceLevel, 0),
  });

  const backtest = await runBacktest(config, await fetchCandles(config));
  const result = simulate(backtest, config.initialCapital, monteCarloConfig);
  printBacktest(backtest);
  printStatistics(result);
  printConfidenceIntervals(result, monteCarloConfig.confidenceLevel);
  printProbabilities(result);
  printScenarios(result);
  printInterpretation(result);
  console.log('');

  const { trades, metrics } = backtest;
  await saveWithSpinner('Monte Carlo results', () => new ResultManager().saveMonteCarlo(strategy, symbol, interval, {
    type: 'montecarlo',
    strategy,
    symbol,
    interval,
    config,
    initialBacktest: {
      totalTrades: trades.length,
      winRate: metrics.winRate,
      profitFactor: metrics.profitFactor,
      sharpeRatio: metrics.sharpeRatio,
      maxDrawdown: metrics.maxDrawdownPercent,
      totalReturn: metrics.totalPnlPercent,
    },
    monteCarloConfig,
    statistics: result.statistics,
    confidenceIntervals: result.confidenceIntervals,
    probabilities: result.probabilities,
    worstCase: toSavedCase(result.worstCase),
    bestCase: toSavedCase(result.bestCase),
    medianCase: toSavedCase(result.medianCase),
    timestamp: new Date().toISOString(),
  }));
};

export const montecarloCommand = async (options: MonteCarloOptions): Promise<void> => {
  const logger = new BacktestLogger(options.verbose ? LogLevel.VERBOSE : LogLevel.INFO);
  try {
    await analyze(options, logger);
  } catch (error) {
    exitWithFailure(error, { action: 'Monte Carlo simulation', logger, verbose: options.verbose });
  }
};
