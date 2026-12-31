import type { BacktestConfig, BacktestMetrics, BacktestResult } from '@marketmind/types';
import chalk from 'chalk';
import { BacktestEngine } from '../../services/backtesting/BacktestEngine';
import { ResultManager } from '../../services/backtesting/ResultManager';
import { readBacktestConfig, saveWithSpinner, type BacktestOptions } from '../utils/backtest-options';
import { exitWithFailure } from '../utils/failure';
import { BacktestLogger, LogLevel } from '../utils/logger';
import { firstMet, printTitle } from '../utils/report';
import { startSpinner } from '../utils/spinner';
import { validateStrategy } from '../utils/strategies';
import { validateNumeric } from '../utils/validators';

export interface ValidateOptions extends BacktestOptions {
  useAdxFilter: boolean;
  useCooldown: boolean;
  cooldownMinutes: string;
  onlyLong: boolean;
  trendPeriod?: string;
  exchange: 'BINANCE' | 'INTERACTIVE_BROKERS';
  assetClass: 'CRYPTO' | 'STOCKS';
}

interface Remark {
  isPositive: boolean;
  text: string;
}

const LONGEST_COOLDOWN_MINUTES = 10_080;
const LONGEST_TREND_PERIOD = 1000;
const TRADES_SHOWN = 5;

const good = (text: string): Remark => ({ isPositive: true, text });
const weak = (text: string): Remark => ({ isPositive: false, text });

const readConfig = (options: ValidateOptions): BacktestConfig => ({
  ...readBacktestConfig(options),
  exchange: options.exchange,
  assetClass: options.assetClass,
  useAdxFilter: options.useAdxFilter,
  useCooldown: options.useCooldown,
  cooldownMinutes: validateNumeric(options.cooldownMinutes, 'Cooldown minutes', 0, LONGEST_COOLDOWN_MINUTES),
  onlyLong: options.onlyLong,
  trendFilterPeriod: options.trendPeriod === undefined ? undefined : validateNumeric(options.trendPeriod, 'Trend period', 1, LONGEST_TREND_PERIOD),
});

const remarksOn = ({ winRate, profitFactor, sharpeRatio = 0, maxDrawdownPercent, totalTrades }: BacktestMetrics): Remark[] => {
  const [rate, factor, sharpe, drawdown] = [winRate.toFixed(1), profitFactor.toFixed(2), sharpeRatio.toFixed(2), maxDrawdownPercent.toFixed(2)];
  const remarks = [
    firstMet([
      [winRate >= 60, good(`Excellent win rate (${rate}%)`)],
      [winRate >= 50, good(`Good win rate (${rate}%)`)],
      [winRate >= 40, weak(`Low win rate (${rate}%) - consider tighter entry filters`)],
    ], weak(`Very low win rate (${rate}%) - strategy may need revision`)),
    firstMet([
      [profitFactor >= 2, good(`Excellent profit factor (${factor})`)],
      [profitFactor >= 1.5, good(`Good profit factor (${factor})`)],
      [profitFactor >= 1, weak(`Marginal profit factor (${factor}) - needs optimization`)],
    ], weak(`Negative profit factor (${factor}) - strategy loses money`)),
    firstMet([
      [sharpeRatio >= 2, good(`Excellent Sharpe ratio (${sharpe})`)],
      [sharpeRatio >= 1, good(`Acceptable Sharpe ratio (${sharpe})`)],
    ], weak(`Low Sharpe ratio (${sharpe}) - high volatility vs returns`)),
    firstMet([
      [maxDrawdownPercent < 10, good(`Low max drawdown (${drawdown}%)`)],
      [maxDrawdownPercent < 20, good(`Acceptable max drawdown (${drawdown}%)`)],
      [maxDrawdownPercent < 30, weak(`High max drawdown (${drawdown}%) - risky for live trading`)],
    ], weak(`Very high max drawdown (${drawdown}%) - not recommended for live`)),
  ];
  if (totalTrades < 30) remarks.push(weak(`Low sample size (${totalTrades} trades) - results may not be statistically significant`));
  else if (totalTrades >= 50) remarks.push(good(`Good sample size (${totalTrades} trades)`));
  return remarks;
};

const printRemarks = (title: string, remarks: Remark[], color: 'green' | 'yellow'): void => {
  if (remarks.length === 0) return;
  console.log(chalk[color].bold(title));
  for (const { text } of remarks) console.log(chalk[color](`  • ${text}`));
  console.log('');
};

const printInterpretation = (metrics: BacktestMetrics): void => {
  const remarks = remarksOn(metrics);
  printTitle('INTERPRETATION:');
  printRemarks('✓ Positives:', remarks.filter(({ isPositive }) => isPositive), 'green');
  printRemarks('! Areas for Improvement:', remarks.filter(({ isPositive }) => !isPositive), 'yellow');

  const { winRate, profitFactor, maxDrawdownPercent, totalPnlPercent } = metrics;
  const isPromising = winRate >= 50 && profitFactor >= 1.5 && maxDrawdownPercent < 25 && totalPnlPercent > 0;
  console.log(isPromising
    ? chalk.green.bold('✓ RECOMMENDATION: ') + chalk.white('Strategy shows promise! Consider parameter optimization.')
    : chalk.yellow.bold('! RECOMMENDATION: ') + chalk.white('Strategy needs optimization before live trading.'));
  console.log('');
};

const printOutcome = ({ duration, metrics: { totalPnl, totalPnlPercent } }: BacktestResult, initialCapital: number): void => {
  const finalEquity = initialCapital + totalPnl;
  const colorOfEquity = finalEquity > initialCapital ? chalk.green : chalk.red;
  console.log(chalk.gray(`✓ Backtest completed in ${(duration / 1000).toFixed(2)}s`));
  console.log(
    chalk.gray('✓ Final equity: ')
    + colorOfEquity(`$${finalEquity.toFixed(2)}`)
    + chalk.gray(` (${totalPnlPercent >= 0 ? '+' : ''}${totalPnlPercent.toFixed(2)}%)`),
  );
  console.log('');
};

const runWithSpinner = async (config: BacktestConfig): Promise<BacktestResult> => {
  const spinner = startSpinner('Fetching historical data...');
  try {
    return await new BacktestEngine().run(config);
  } finally {
    spinner.stop();
  }
};

const validate = async (options: ValidateOptions, logger: BacktestLogger): Promise<void> => {
  const { strategy } = options;
  await validateStrategy(strategy);
  const config = readConfig(options);
  const { symbol, interval, initialCapital } = config;
  logger.header(`BACKTEST VALIDATION - ${strategy.toUpperCase()}`, {
    'Symbol': symbol,
    'Interval': interval,
    'Period': `${config.startDate} → ${config.endDate}`,
    'Capital': `$${initialCapital.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
    'Exchange': options.exchange === 'INTERACTIVE_BROKERS' ? 'IB' : 'Binance',
    'Asset Class': options.assetClass,
  });

  const result = await runWithSpinner(config);
  if (options.verbose && result.trades.length > 0) logger.trades(result.trades, TRADES_SHOWN);
  logger.metrics(result.metrics);
  printOutcome(result, initialCapital);
  printInterpretation(result.metrics);
  console.log('');
  await saveWithSpinner('result', () => new ResultManager().saveValidation(strategy, symbol, interval, config, result));
};

export const validateCommand = async (options: ValidateOptions): Promise<void> => {
  const logger = new BacktestLogger(options.verbose ? LogLevel.VERBOSE : LogLevel.INFO);
  try {
    await validate(options, logger);
  } catch (error) {
    exitWithFailure(error, { action: 'Backtest', logger, verbose: options.verbose });
  }
};
