#!/usr/bin/env node

import chalk from 'chalk';
import { Command } from 'commander';
import { batchBacktestCommand } from './commands/batch-backtest';
import { benchmarkCommand } from './commands/benchmark';
import { compareCommand } from './commands/compare';
import { exportCommand } from './commands/export';
import { montecarloCommand } from './commands/montecarlo';
import { optimizeCommand } from './commands/optimize';
import { sensitivityCommand } from './commands/sensitivity';
import { validateCommand } from './commands/validate';
import { walkforwardCommand } from './commands/walkforward';

const collectValues = (value: string, previous: string[]): string[] => [...previous, value];

const addBacktestOptions = (command: Command): Command => command
  .requiredOption('-s, --strategy <id>', 'Strategy id: the name of a .pine file without the extension (e.g., ema-crossover)')
  .requiredOption('--symbol <symbol>', 'Trading symbol (e.g., BTCUSDT, ETHUSDT, SOLUSDT)')
  .requiredOption('-i, --interval <interval>', 'Timeframe (e.g., 1h, 4h, 1d)')
  .requiredOption('--start <date>', 'Start date (YYYY-MM-DD)')
  .requiredOption('--end <date>', 'End date (YYYY-MM-DD)')
  .option('-c, --capital <amount>', 'Initial capital in USD', '1000')
  .option('--stop-loss <percent>', 'Stop loss % for a strategy that gives none')
  .option('--take-profit <percent>', 'Take profit % for a strategy that gives none')
  .option('--min-confidence <level>', 'Min confidence 0-100')
  .option('--position-size <percent>', 'Position size as % of the equity (default: 10)')
  .option('--max-concurrent <n>', 'Max positions open at the same time (default: 10)')
  .option('--max-exposure <percent>', 'Max total exposure as % of the equity (default: 100)')
  .option('--daily-loss-limit <percent>', 'Daily loss, as % of the capital, that stops new trades (default: no limit)')
  .option('--commission <percent>', 'Trading commission percentage', '0.1')
  .option('--with-trend', 'Enable the EMA trend filter (only trade with trend)', false);

const program = new Command();

program
  .name('backtest')
  .description('CLI tool for running and optimizing trading strategy backtests')
  .version('1.0.0');

addBacktestOptions(program.command('validate').description('Validate a trading strategy with detailed backtest'))
  .option('--use-adx-filter, --no-use-adx-filter', 'Use ADX to filter direction (LONG: +DI > -DI, SHORT: -DI > +DI)', true)
  .option('--use-cooldown', 'Simulate cooldown between trades (same as auto trading)', false)
  .option('--cooldown-minutes <n>', 'Minutes of cooldown per strategy-symbol-interval', '15')
  .option('--only-long', 'Only allow LONG positions (buy only, no shorts)', false)
  .option('--trend-period <n>', 'EMA period for trend filter (9, 21, 50, 70, 100, 200)')
  .option('--exchange <exchange>', 'Exchange for data/trading: BINANCE, INTERACTIVE_BROKERS (default: BINANCE)', 'BINANCE')
  .option('--asset-class <class>', 'Asset class: CRYPTO, STOCKS (default: CRYPTO)', 'CRYPTO')
  .option('-v, --verbose', 'Show detailed trade-by-trade logs', false)
  .action(validateCommand);

addBacktestOptions(program.command('optimize').description('Optimize strategy parameters via grid search'))
  .option('--param <param>', 'Parameter to optimize (format: name=val1,val2,val3)', collectValues, [])
  .option('--preset <name>', 'Optimization preset: conservative, balanced, aggressive, trendfollowing')
  .option('--sort-by <metric>', 'Metric to sort by', 'totalPnlPercent')
  .option('--top <n>', 'Number of top results to display', '10')
  .option('--parallel <n>', 'Number of parallel workers', '4')
  .option('--min-win-rate <percent>', 'Filter results by minimum win rate')
  .option('--min-profit-factor <value>', 'Filter results by minimum profit factor')
  .option('-v, --verbose', 'Show detailed logs', false)
  .action(optimizeCommand);

program
  .command('compare')
  .description('Compare multiple backtest results')
  .argument('<files...>', 'Result files to compare (JSON format)')
  .option('-v, --verbose', 'Show detailed logs', false)
  .action(compareCommand);

program
  .command('export')
  .description('Export backtest results to CSV')
  .argument('<file>', 'Result file to export (JSON format)')
  .option('-o, --output <path>', 'Output CSV file path')
  .option('-v, --verbose', 'Show detailed logs and CSV preview', false)
  .action(exportCommand);

addBacktestOptions(program.command('walkforward').description('Run walk-forward analysis to validate strategy robustness'))
  .requiredOption('--param <param>', 'Parameter to optimize (format: name=val1,val2,val3)', collectValues, [])
  .option('--training-months <n>', 'Training window size in months', '6')
  .option('--testing-months <n>', 'Testing window size in months', '2')
  .option('--step-months <n>', 'Step size for moving windows in months', '2')
  .option('-v, --verbose', 'Show detailed logs including all windows', false)
  .action(walkforwardCommand);

addBacktestOptions(program.command('montecarlo').description('Run Monte Carlo simulation for statistical analysis'))
  .option('--simulations <n>', 'Number of Monte Carlo simulations (100-100000)', '1000')
  .option('--confidence-level <level>', 'Confidence level (0.80-0.99)', '0.95')
  .option('-v, --verbose', 'Show detailed logs', false)
  .action(montecarloCommand);

addBacktestOptions(program.command('sensitivity').description('Analyze parameter sensitivity to detect over-optimization'))
  .requiredOption('--param <param>', 'Parameter to analyze (format: name=val1,val2,val3)', collectValues, [])
  .option('--metric <metric>', 'Metric to analyze (sharpeRatio, totalReturn, profitFactor, winRate)', 'sharpeRatio')
  .option('-v, --verbose', 'Show detailed parameter-by-parameter results', false)
  .action(sensitivityCommand);

program
  .command('benchmark')
  .description('Run benchmark validation suite against industry-known strategies')
  .requiredOption('--start <date>', 'Start date (YYYY-MM-DD)')
  .requiredOption('--end <date>', 'End date (YYYY-MM-DD)')
  .option('-c, --capital <amount>', 'Initial capital in USD', '1000')
  .option('-s, --strategy <type>', 'Run specific strategy benchmark only')
  .option('-v, --verbose', 'Show detailed logs', false)
  .action(benchmarkCommand);

program
  .command('batch')
  .description('Run batch backtests across all strategies, symbols, and timeframes')
  .requiredOption('--start <date>', 'Start date (YYYY-MM-DD)')
  .requiredOption('--end <date>', 'End date (YYYY-MM-DD)')
  .option('-c, --capital <amount>', 'Initial capital in USD', '10000')
  .option('--parallel <n>', 'Number of parallel workers', '4')
  .option('--strategies <list>', 'Comma-separated strategy IDs (default: all strategies)')
  .option('--symbols <list>', 'Comma-separated symbols (default: BTCUSDT,ETHUSDT,SOLUSDT,XRPUSDT)')
  .option('--intervals <list>', 'Comma-separated intervals (default: 1m,5m,15m,30m,1h,4h,1d,1w)')
  .option('-o, --output <path>', 'Output file path for CSV results')
  .option('-m, --market-type <type>', 'Market type: SPOT or FUTURES', 'SPOT')
  .option('-l, --leverage <n>', 'Leverage for FUTURES (1-125)', '1')
  .option('--exchange <exchange>', 'Exchange for data/trading: BINANCE, INTERACTIVE_BROKERS (default: BINANCE)', 'BINANCE')
  .option('--asset-class <class>', 'Asset class: CRYPTO, STOCKS (default: CRYPTO)', 'CRYPTO')
  .option('--use-mtf-filter', 'Enable Multi-Timeframe filter', true)
  .option('--no-use-mtf-filter', 'Disable Multi-Timeframe filter')
  .option('--use-btc-correlation-filter', 'Enable BTC correlation filter', true)
  .option('--no-use-btc-correlation-filter', 'Disable BTC correlation filter')
  .option('--use-market-regime-filter', 'Enable market regime filter', true)
  .option('--no-use-market-regime-filter', 'Disable market regime filter')
  .option('--use-funding-filter', 'Enable funding rate filter (FUTURES only)', true)
  .option('--no-use-funding-filter', 'Disable funding rate filter')
  .option('--use-confluence-scoring', 'Enable confluence scoring', true)
  .option('--no-use-confluence-scoring', 'Disable confluence scoring')
  .option('--use-momentum-timing-filter', 'Enable momentum timing filter', true)
  .option('--no-use-momentum-timing-filter', 'Disable momentum timing filter')
  .option('--include-disabled', 'Include disabled strategies', false)
  .option('-v, --verbose', 'Show detailed logs', false)
  .action(batchBacktestCommand);

program.exitOverride();

try {
  program.parse(process.argv);
} catch (error) {
  if (error instanceof Error) {
    console.error(chalk.red('\n✗ Error:'), error.message);
    process.exit(1);
  }
}

if (!process.argv.slice(2).length) {
  program.outputHelp();
}
