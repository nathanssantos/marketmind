import 'dotenv/config';
import { TRADING_DEFAULTS } from '@marketmind/types';
import type { MultiWatcherBacktestConfig, MultiWatcherBacktestResult, WatcherConfig } from '@marketmind/types';
import { db } from '../db';
import { autoTradingConfig, type AutoTradingConfig } from '../db/schema';
import { loadWatchers } from '../services/backtesting/configured-watchers';
import { MultiWatcherBacktestEngine } from '../services/backtesting/MultiWatcherBacktestEngine';
import { parseEnabledSetupTypes } from '../utils/profile-transformers';

const DEFAULT_PERIOD = { start: '2024-01-11', end: '2025-01-11' };
const INITIAL_CAPITAL = 10_000;
const COOLDOWN_MINUTES = 15;
const TREND_EMA_PERIOD = 21;

const FIBONACCI_LEVELS: Partial<Record<string, number>> = {
  '1': 1.0,
  '1.272': 1.272,
  '1.382': 1.382,
  '1.5': 1.5,
  '1.618': 1.618,
  '2': 2.0,
  '2.272': 2.272,
  '2.618': 2.618,
};

const formatCurrency = (value: number): string =>
  value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const formatPercent = (value: number): string => `${value.toFixed(2)}%`;

const readArgument = (name: string): string | undefined =>
  process.argv.find((argument) => argument.startsWith(`--${name}=`))?.split('=')[1];

const stopWith = (message: string): never => {
  console.error(message);
  process.exit(1);
};

const printConfig = (config: AutoTradingConfig): void => {
  console.log('> Auto-Trading Config:');
  console.log(`   - Wallet ID: ${config.walletId}`);
  console.log(`   - Position Size: ${config.positionSizePercent}%`);
  console.log(`   - Max Position Size: ${config.maxPositionSize}%`);
  console.log(`   - Daily Loss Limit: ${config.dailyLossLimit}%`);
  console.log(`   - Leverage: ${config.leverage}x`);
  console.log(`   - TP Mode: ${config.tpCalculationMode}`);
  console.log(`   - Filters: Stochastic=${config.useStochasticFilter}, ADX=${config.useAdxFilter}, Trend=${config.useTrendFilter}`);
  console.log();
};

const printWatchers = (watchers: WatcherConfig[]): void => {
  console.log(`> Active Watchers (${watchers.length}):`);
  for (const { symbol, interval, marketType, setupTypes = [] } of watchers) {
    console.log(`   - ${symbol} @ ${interval} (${marketType}) - Strategies: ${setupTypes.join(', ')}`);
  }
  console.log();
};

const readRunArguments = (config: AutoTradingConfig) => {
  const target = readArgument('fib-target') ?? config.fibonacciTargetLevel;
  const customLevel = readArgument('fib-level');
  return {
    startDate: readArgument('start') ?? DEFAULT_PERIOD.start,
    endDate: readArgument('end') ?? DEFAULT_PERIOD.end,
    tpMode: (readArgument('tp-mode') ?? config.tpCalculationMode) as AutoTradingConfig['tpCalculationMode'],
    target,
    fibonacciTpLevel: customLevel === undefined ? FIBONACCI_LEVELS[target] : parseFloat(customLevel),
  };
};

type RunArguments = ReturnType<typeof readRunArguments>;

const printRunArguments = ({ startDate, endDate, tpMode, target, fibonacciTpLevel }: RunArguments): void => {
  console.log(`# Backtest Period: ${startDate} to ${endDate}`);
  console.log(`> Initial Capital: $${formatCurrency(INITIAL_CAPITAL)}`);
  const targetNote = tpMode === 'fibonacci' ? ` (target: ${target})` : '';
  console.log(`> TP Mode: ${tpMode}${targetNote}`);
  if (fibonacciTpLevel) console.log(`   Fibonacci TP Level: ${(fibonacciTpLevel * 100).toFixed(1)}%`);
  console.log();
};

const toBacktestConfig = (
  config: AutoTradingConfig,
  watchers: WatcherConfig[],
  { startDate, endDate, tpMode, fibonacciTpLevel }: RunArguments,
): MultiWatcherBacktestConfig => ({
  watchers,
  startDate,
  endDate,
  initialCapital: INITIAL_CAPITAL,
  positionSizePercent: parseFloat(config.positionSizePercent),
  useStochasticFilter: config.useStochasticFilter,
  useAdxFilter: config.useAdxFilter,
  useTrendFilter: config.useTrendFilter,
  minRiskRewardRatio: TRADING_DEFAULTS.MIN_RISK_REWARD_RATIO,
  useCooldown: true,
  cooldownMinutes: COOLDOWN_MINUTES,
  useMtfFilter: config.useMtfFilter,
  useBtcCorrelationFilter: config.useBtcCorrelationFilter,
  useMarketRegimeFilter: config.useMarketRegimeFilter,
  useVolumeFilter: config.useVolumeFilter,
  useFundingFilter: config.useFundingFilter,
  useConfluenceScoring: config.useConfluenceScoring,
  confluenceMinScore: config.confluenceMinScore,
  useMomentumTimingFilter: config.useMomentumTimingFilter,
  trendFilterPeriod: TREND_EMA_PERIOD,
  setupTypes: parseEnabledSetupTypes(config.enabledSetupTypes),
  useSharedExposure: true,
  marketType: watchers[0]?.marketType ?? 'FUTURES',
  leverage: config.leverage ?? 1,
  tpCalculationMode: tpMode,
  fibonacciTpLevel,
});

const printPerformance = ({ metrics }: MultiWatcherBacktestResult): void => {
  console.log('\n> BACKTEST RESULTS');
  console.log('===================\n');

  console.log('> Performance:');
  console.log(`   - Final Equity: $${formatCurrency(INITIAL_CAPITAL + metrics.totalPnl)}`);
  console.log(`   - Total P&L: $${formatCurrency(metrics.totalPnl)} (${formatPercent(metrics.totalPnlPercent)})`);
  console.log(`   - Max Drawdown: $${formatCurrency(metrics.maxDrawdown)} (${formatPercent(metrics.maxDrawdownPercent)})`);
  console.log();

  console.log('> Trade Statistics:');
  console.log(`   - Total Trades: ${metrics.totalTrades}`);
  console.log(`   - Winning: ${metrics.winningTrades} | Losing: ${metrics.losingTrades}`);
  console.log(`   - Win Rate: ${formatPercent(metrics.winRate)}`);
  console.log(`   - Profit Factor: ${metrics.profitFactor.toFixed(2)}`);
  console.log(`   - Avg Win: $${formatCurrency(metrics.avgWin)} | Avg Loss: $${formatCurrency(Math.abs(metrics.avgLoss))}`);
  console.log(`   - Largest Win: $${formatCurrency(metrics.largestWin)} | Largest Loss: $${formatCurrency(Math.abs(metrics.largestLoss))}`);
  console.log(`   - Total Commission: $${formatCurrency(metrics.totalCommission)}`);
  console.log();

  console.log('⏱️ Trade Duration:');
  console.log(`   - Average: ${metrics.avgTradeDuration.toFixed(0)} min`);
  console.log(`   - Avg Win: ${metrics.avgWinDuration.toFixed(0)} min | Avg Loss: ${metrics.avgLossDuration.toFixed(0)} min`);
  console.log();
};

const printWatcherStats = ({ watcherStats }: MultiWatcherBacktestResult): void => {
  console.log('> Watcher Performance:');
  for (const stats of watcherStats) {
    console.log(`   ${stats.symbol} @ ${stats.interval}:`);
    console.log(`      Setups: ${stats.totalSetups} | Executed: ${stats.tradesExecuted} | Skipped: ${stats.tradesSkipped}`);
    console.log(`      P&L: $${formatCurrency(stats.pnl)} | Win Rate: ${stats.winRate > 0 ? formatPercent(stats.winRate) : 'N/A'}`);
    if (Object.keys(stats.skippedReasons).length > 0) console.log(`      Skip Reasons: ${JSON.stringify(stats.skippedReasons)}`);
  }
  console.log();
};

const runMultiWatcherBacktest = async (): Promise<void> => {
  console.log('> Multi-Watcher Backtest Runner');
  console.log('================================\n');

  const [config] = await db.select().from(autoTradingConfig).limit(1);
  if (!config) return stopWith('✗ No auto-trading config found in database');
  printConfig(config);

  const watchers = await loadWatchers(config);
  if (watchers.length === 0) stopWith('✗ No active watchers found for wallet');
  printWatchers(watchers);

  const runArguments = readRunArguments(config);
  printRunArguments(runArguments);

  console.log('~ Running backtest... (this may take a few minutes)\n');
  const engine = new MultiWatcherBacktestEngine(toBacktestConfig(config, watchers, runArguments));
  const startTime = Date.now();
  try {
    const result = await engine.run();
    const seconds = (Date.now() - startTime) / 1000;
    printPerformance(result);
    printWatcherStats(result);
    console.log(`✓ Backtest completed in ${seconds.toFixed(1)}s`);
    console.log(`   Backtest ID: ${result.id}`);
  } catch (error) {
    console.error('✗ Backtest failed:', error);
    process.exit(1);
  }

  process.exit(0);
};

runMultiWatcherBacktest().catch(console.error);
