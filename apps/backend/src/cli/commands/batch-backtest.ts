import type { MarketType } from '@marketmind/types';
import chalk from 'chalk';
import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { dirname } from 'path';
import { setTimeout as sleep } from 'timers/promises';
import { BATCH_BACKTEST_TIMEFRAMES, TRADING_DEFAULTS } from '@marketmind/types';
import { BacktestEngine } from '../../services/backtesting/BacktestEngine';
import { chunk } from '../../services/backtesting/parameter-grid';
import { createStrategyLibrary } from '../../services/pine/strategy-library';

const DEFAULT_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT'];

interface BatchResult {
  strategy: string;
  symbol: string;
  interval: string;
  totalTrades: number;
  winRate: number;
  profitFactor: number;
  totalPnlPercent: number;
  sharpeRatio: number;
  maxDrawdownPercent: number;
  avgTradeDuration: number;
  status: 'success' | 'error' | 'no_trades';
  errorMessage?: string;
}

export interface BatchOptions {
  start: string;
  end: string;
  capital: string;
  parallel: string;
  output?: string;
  strategies?: string;
  symbols?: string;
  intervals?: string;
  marketType: MarketType;
  leverage: string;
  exchange: 'BINANCE' | 'INTERACTIVE_BROKERS';
  assetClass: 'CRYPTO' | 'STOCKS';
  useMtfFilter: boolean;
  useBtcCorrelationFilter: boolean;
  useMarketRegimeFilter: boolean;
  useFundingFilter: boolean;
  useConfluenceScoring: boolean;
  useMomentumTimingFilter: boolean;
  includeDisabled: boolean;
  verbose: boolean;
}

type Combination = Pick<BatchResult, 'strategy' | 'symbol' | 'interval'>;

const PAUSE_BETWEEN_GROUPS_MS = 100;
const SLIPPAGE_PERCENT = 0.1;

const STATUS_ICONS: Record<BatchResult['status'], string> = {
  success: chalk.green('✓'),
  no_trades: chalk.yellow('○'),
  error: chalk.red('✗'),
};

const NO_METRICS = {
  totalTrades: 0,
  winRate: 0,
  profitFactor: 0,
  totalPnlPercent: 0,
  sharpeRatio: 0,
  maxDrawdownPercent: 0,
  avgTradeDuration: 0,
};

const runCombination = async (engine: BacktestEngine, combination: Combination, options: BatchOptions): Promise<BatchResult> => {
  const { strategy, symbol, interval } = combination;
  try {
    const { trades, metrics } = await engine.run({
      symbol,
      interval,
      startDate: options.start,
      endDate: options.end,
      initialCapital: parseFloat(options.capital),
      exchange: options.exchange,
      assetClass: options.assetClass,
      setupTypes: [strategy],
      useAlgorithmicLevels: true,
      slippagePercent: SLIPPAGE_PERCENT,
      minRiskRewardRatio: TRADING_DEFAULTS.MIN_RISK_REWARD_RATIO,
      marketType: options.marketType,
      leverage: parseInt(options.leverage, 10),
      useMtfFilter: options.useMtfFilter,
      useBtcCorrelationFilter: options.useBtcCorrelationFilter,
      useMarketRegimeFilter: options.useMarketRegimeFilter,
      useFundingFilter: options.marketType === 'FUTURES' && options.useFundingFilter,
      useConfluenceScoring: options.useConfluenceScoring,
      useMomentumTimingFilter: options.useMomentumTimingFilter,
    });
    if (trades.length === 0) return { ...combination, ...NO_METRICS, status: 'no_trades' };

    return {
      ...combination,
      totalTrades: metrics.totalTrades,
      winRate: metrics.winRate,
      profitFactor: metrics.profitFactor,
      totalPnlPercent: metrics.totalPnlPercent,
      sharpeRatio: metrics.sharpeRatio ?? 0,
      maxDrawdownPercent: metrics.maxDrawdownPercent,
      avgTradeDuration: metrics.avgTradeDuration,
      status: 'success',
    };
  } catch (error) {
    return { ...combination, ...NO_METRICS, status: 'error', errorMessage: error instanceof Error ? error.message : String(error) };
  }
};

const formatDuration = (ms: number): string => {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);

  if (hours > 0) {
    return `${hours}h ${minutes % 60}m ${seconds % 60}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${seconds % 60}s`;
  }
  return `${seconds}s`;
};

const generateCSV = (results: BatchResult[]): string => {
  const headers = [
    'Strategy',
    'Symbol',
    'Interval',
    'Total Trades',
    'Win Rate %',
    'Profit Factor',
    'Total PnL %',
    'Sharpe Ratio',
    'Max Drawdown %',
    'Avg Trade Duration (min)',
    'Status',
    'Error',
  ];

  const rows = results.map((r) => [
    r.strategy,
    r.symbol,
    r.interval,
    r.totalTrades.toString(),
    r.winRate.toFixed(2),
    r.profitFactor.toFixed(2),
    r.totalPnlPercent.toFixed(2),
    r.sharpeRatio.toFixed(2),
    r.maxDrawdownPercent.toFixed(2),
    r.avgTradeDuration.toFixed(2),
    r.status,
    r.errorMessage ?? '',
  ]);

  return [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
};

const RULE = '─'.repeat(80);
const BANNER = '═'.repeat(67);

const averageOf = (results: BatchResult[], pick: (result: BatchResult) => number): number =>
  results.reduce((sum, result) => sum + pick(result), 0) / results.length;

const highestBy = (results: BatchResult[], pick: (result: BatchResult) => number): BatchResult | undefined => {
  let highest: BatchResult | undefined;
  for (const result of results) if (!highest || pick(result) > pick(highest)) highest = result;
  return highest;
};

const rankStrategies = (results: BatchResult[]) => {
  const byStrategy = new Map<string, BatchResult[]>();
  for (const result of results) byStrategy.set(result.strategy, [...(byStrategy.get(result.strategy) ?? []), result]);

  return Array.from(byStrategy, ([strategy, runs]) => ({
    strategy,
    avgWinRate: averageOf(runs, ({ winRate }) => winRate),
    avgProfitFactor: averageOf(runs, ({ profitFactor }) => profitFactor),
    avgPnl: averageOf(runs, ({ totalPnlPercent }) => totalPnlPercent),
    totalTrades: runs.reduce((sum, run) => sum + run.totalTrades, 0),
    count: runs.length,
  })).sort((a, b) => b.avgPnl - a.avgPnl);
};

const describeRanking = ({ strategy, avgWinRate, avgProfitFactor, avgPnl, totalTrades, count }: ReturnType<typeof rankStrategies>[number]): string => {
  const pnlColor = avgPnl > 0 ? chalk.green : chalk.red;
  const profitFactorColor = avgProfitFactor > 1 ? chalk.green : chalk.red;
  return [
    strategy.padEnd(30),
    `${avgWinRate.toFixed(1)}%`.padEnd(12),
    profitFactorColor(avgProfitFactor.toFixed(2).padEnd(10)),
    pnlColor(`${avgPnl.toFixed(1)}%`.padEnd(12)),
    totalTrades.toString().padEnd(10),
    count,
  ].join('');
};

const describeTopPerformer = (label: string, winner: BatchResult | undefined, format: (winner: BatchResult) => string): string[] => {
  if (!winner) return [];
  return [`  ${label}: ${chalk.green(winner.strategy)} on ${winner.symbol}/${winner.interval} → ${chalk.green(format(winner))}`];
};

const describeTopPerformers = (successful: BatchResult[]): string[] => {
  if (successful.length === 0) return [];
  return [
    '',
    chalk.bold('Top Performers:'),
    ...describeTopPerformer('Best PnL%', highestBy(successful, ({ totalPnlPercent }) => totalPnlPercent), ({ totalPnlPercent }) => `${totalPnlPercent.toFixed(1)}%`),
    ...describeTopPerformer('Best Win Rate', highestBy(successful, ({ winRate }) => winRate), ({ winRate }) => `${winRate.toFixed(1)}%`),
    ...describeTopPerformer('Best Profit Factor', highestBy(successful, ({ profitFactor }) => profitFactor), ({ profitFactor }) => profitFactor.toFixed(2)),
  ];
};

const summarize = (results: BatchResult[]): string => {
  const countOf = (status: BatchResult['status']): number => results.filter((result) => result.status === status).length;
  const successful = results.filter(({ status }) => status === 'success');
  const columns = `${'Strategy'.padEnd(30)}${'Avg Win%'.padEnd(12)}${'Avg PF'.padEnd(10)}${'Avg PnL%'.padEnd(12)}${'Trades'.padEnd(10)}Tests`;

  return [
    '',
    chalk.bold.cyan(BANNER),
    chalk.bold.cyan('                      BATCH BACKTEST SUMMARY                        '),
    chalk.bold.cyan(BANNER),
    '',
    chalk.bold('Test Results:'),
    `  ${STATUS_ICONS.success} Successful: ${successful.length}`,
    `  ${STATUS_ICONS.no_trades} No trades: ${countOf('no_trades')}`,
    `  ${STATUS_ICONS.error} Errors: ${countOf('error')}`,
    `  Total: ${results.length}`,
    '',
    chalk.bold('Strategy Rankings (by Avg PnL%):'),
    RULE,
    chalk.gray(columns),
    RULE,
    ...rankStrategies(successful).map(describeRanking),
    RULE,
    ...describeTopPerformers(successful),
    '',
  ].join('\n');
};

const splitList = (list: string | undefined, fallback: readonly string[]): readonly string[] =>
  list ? list.split(',').map((item) => item.trim()) : fallback;

const onOrOff = (isOn: boolean): string => (isOn ? chalk.green('ON') : chalk.gray('OFF'));

const describePnl = ({ status, totalPnlPercent }: BatchResult): string => {
  if (status !== 'success') return chalk.gray('N/A');
  return totalPnlPercent >= 0 ? chalk.green(`+${totalPnlPercent.toFixed(1)}%`) : chalk.red(`${totalPnlPercent.toFixed(1)}%`);
};

const printConfiguration = (
  options: BatchOptions,
  { strategies, symbols, intervals }: { strategies: readonly string[]; symbols: readonly string[]; intervals: readonly string[] },
): void => {
  const totalCombinations = strategies.length * symbols.length * intervals.length;
  console.log(chalk.bold('Configuration:'));
  console.log(`  Period: ${options.start} to ${options.end}`);
  console.log(`  Capital: $${parseFloat(options.capital).toLocaleString()}`);
  console.log(`  Exchange: ${chalk.cyan(options.exchange === 'INTERACTIVE_BROKERS' ? 'Interactive Brokers' : 'Binance')}`);
  console.log(`  Asset Class: ${chalk.cyan(options.assetClass)}`);
  console.log(`  Market Type: ${chalk.cyan(options.marketType)}`);
  console.log(`  Leverage: ${options.leverage}x`);
  console.log(`  Parallel workers: ${parseInt(options.parallel, 10)}`);
  console.log(`  Strategies: ${strategies.length}${options.includeDisabled ? ' (including disabled)' : ''}`);
  console.log(`  Symbols: ${symbols.join(', ')}`);
  console.log(`  Intervals: ${intervals.join(', ')}`);
  console.log(`  Total combinations: ${chalk.bold(totalCombinations.toString())}`);
  console.log(chalk.bold('Filters:'));
  console.log(`  MTF Filter: ${onOrOff(options.useMtfFilter)}`);
  console.log(`  BTC Correlation: ${onOrOff(options.useBtcCorrelationFilter)}`);
  console.log(`  Market Regime: ${onOrOff(options.useMarketRegimeFilter)}`);
  console.log(`  Funding Filter: ${onOrOff(options.useFundingFilter)}`);
  console.log(`  Confluence: ${onOrOff(options.useConfluenceScoring)}`);
  console.log(`  Momentum Timing: ${onOrOff(options.useMomentumTimingFilter)}`);
  console.log('');
};

const saveResults = (results: BatchResult[], output: string): void => {
  const outputDir = dirname(output);
  if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });

  const csvPath = output.endsWith('.csv') ? output : `${output}.csv`;
  writeFileSync(csvPath, generateCSV(results));
  console.log(chalk.green(`\n✓ CSV saved to: ${csvPath}`));

  const jsonPath = csvPath.replace('.csv', '.json');
  writeFileSync(jsonPath, JSON.stringify(results, null, 2));
  console.log(chalk.green(`✓ JSON saved to: ${jsonPath}`));
};

const runInGroups = async (combinations: Combination[], options: BatchOptions, startTime: number): Promise<BatchResult[]> => {
  const engine = new BacktestEngine();
  let completed = 0;

  const runAndReport = async (combination: Combination): Promise<BatchResult> => {
    const result = await runCombination(engine, combination, options);
    completed++;
    const { strategy, symbol, interval } = combination;
    const elapsed = Date.now() - startTime;
    const progress = ((completed / combinations.length) * 100).toFixed(1);
    const remaining = formatDuration((elapsed / completed) * (combinations.length - completed));
    console.log(
      `${STATUS_ICONS[result.status]} [${progress}%] ${strategy.padEnd(28)} ${symbol.padEnd(10)} ${interval.padEnd(4)} → ${describePnl(result).padEnd(15)} (${result.totalTrades} trades) [${formatDuration(elapsed)} / ETA: ${remaining}]`,
    );
    return result;
  };

  const results: BatchResult[] = [];
  for (const [index, group] of chunk(combinations, parseInt(options.parallel, 10)).entries()) {
    if (index > 0) await sleep(PAUSE_BETWEEN_GROUPS_MS);
    results.push(...await Promise.all(group.map(runAndReport)));
  }
  return results;
};

export const batchBacktestCommand = async (options: BatchOptions): Promise<void> => {
  const startTime = Date.now();

  console.log(chalk.bold.cyan(`\n${BANNER}`));
  console.log(chalk.bold.cyan('                   BATCH BACKTEST RUNNER                           '));
  console.log(chalk.bold.cyan(`${BANNER}\n`));

  const library = await createStrategyLibrary().loadAll();
  const enabledStrategies = library.filter(({ metadata }) => options.includeDisabled || metadata.enabled).map(({ metadata }) => metadata.id);
  const strategies = splitList(options.strategies, enabledStrategies);
  const symbols = splitList(options.symbols, DEFAULT_SYMBOLS);
  const intervals = splitList(options.intervals, BATCH_BACKTEST_TIMEFRAMES);
  printConfiguration(options, { strategies, symbols, intervals });

  const availableStrategies = new Set(library.map(({ metadata }) => metadata.id));
  const missingStrategies = strategies.filter((strategy) => !availableStrategies.has(strategy));
  if (missingStrategies.length > 0) {
    console.log(chalk.yellow(`Warning: These strategies were not found: ${missingStrategies.join(', ')}`));
  }

  const validStrategies = strategies.filter((strategy) => availableStrategies.has(strategy));
  if (validStrategies.length === 0) {
    console.error(chalk.red('No valid strategies found!'));
    process.exit(1);
  }

  const combinations = validStrategies.flatMap((strategy) =>
    symbols.flatMap((symbol) => intervals.map((interval): Combination => ({ strategy, symbol, interval }))));
  console.log(chalk.bold(`Running ${combinations.length} backtests...\n`));

  const results = await runInGroups(combinations, options, startTime);

  console.log(`\n${chalk.bold('Completed in')} ${formatDuration(Date.now() - startTime)}`);
  console.log(summarize(results));
  if (options.output) saveResults(results, options.output);
};
