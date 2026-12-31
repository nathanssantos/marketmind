import { parseArgs } from 'util';
import {
  createGranularPriceIndex,
  createSafeLogger,
  type BacktestTradeSetup,
  type DirectionalTrailingConfig,
} from '../services/backtesting/trailing-stop-backtest';
import {
  downloadKlines,
  loadStoredKlines,
  placeTradesAtFixedSteps,
  requireKlines,
  runTrial,
  TRAILING_TRIAL_DEFAULTS,
  wholeDaysPeriod,
  type TrailingTrialConfig,
  type TrialPeriod,
  type TrialSummary,
  type TrialTradePlan,
} from './trailing-stop-trials';

type SearchMode = 'quick' | 'medium' | 'full';
type SearchLogger = ReturnType<typeof createSafeLogger>;

interface DirectionalGrid {
  long: DirectionalTrailingConfig[];
  short: DirectionalTrailingConfig[];
}

interface OptimizationResult extends Omit<TrialSummary, 'results'> {
  longConfig: DirectionalTrailingConfig;
  shortConfig: DirectionalTrailingConfig;
  totalTrades: number;
  maxDrawdown: number;
  sharpeRatio: number;
  trailingExitRate: number;
  score: number;
}

const DEFAULT_PERIOD = { startDate: '2023-01-01', endDate: '2026-01-31' };
const DEFAULT_TOP_N = '20';
const MIN_MAIN_KLINES = 100;
const MIN_GRANULAR_KLINES = 1000;
const GRANULAR_INTERVAL_MS = 5 * 60 * 1000;
const EXPECTED_GRANULAR_SHARE = 0.8;
const MAX_REQUIRED_GRANULAR_KLINES = 100_000;
const PROGRESS_STEP = 100;
const TRADING_DAYS_PER_YEAR = 252;

const TRADE_PLAN: TrialTradePlan = { minKlines: 50, barsBetweenTrades: 12, barsLeftAtTheEnd: 20, maxBarsInTrade: 100 };

const PARAM_RANGES = {
  full: {
    activationPercent: { min: 50, max: 150, step: 10 },
    distancePercent: { min: 10, max: 60, step: 10 },
    atrMultiplier: { min: 1.0, max: 3.5, step: 0.5 },
  },
  medium: {
    activationPercent: { min: 70, max: 120, step: 10 },
    distancePercent: { min: 20, max: 50, step: 10 },
    atrMultiplier: { min: 1.5, max: 3.0, step: 0.5 },
  },
};

const QUICK_GRID: DirectionalGrid = {
  long: [
    { activationPercent: 80, distancePercent: 30, atrMultiplier: 2.0 },
    { activationPercent: 100, distancePercent: 30, atrMultiplier: 2.0 },
    { activationPercent: 100, distancePercent: 25, atrMultiplier: 2.0 },
    { activationPercent: 100, distancePercent: 35, atrMultiplier: 2.0 },
    { activationPercent: 120, distancePercent: 30, atrMultiplier: 2.0 },
  ],
  short: [
    { activationPercent: 80, distancePercent: 30, atrMultiplier: 2.0 },
    { activationPercent: 88.6, distancePercent: 30, atrMultiplier: 2.0 },
    { activationPercent: 100, distancePercent: 30, atrMultiplier: 2.0 },
    { activationPercent: 100, distancePercent: 25, atrMultiplier: 2.0 },
    { activationPercent: 100, distancePercent: 40, atrMultiplier: 2.0 },
  ],
};

const HELP = `
Trailing Stop Optimization

Usage:
  pnpm tsx apps/backend/src/cli/optimize-trailing-stop.ts [options]

Options:
  --symbol <symbol>   Symbol to test (default: BTCUSDT)
  --start <date>      Start date YYYY-MM-DD (default: 2023-01-01)
  --end <date>        End date YYYY-MM-DD (default: 2026-01-31)
  --mode <mode>       Parameter search mode: quick, medium, full (default: medium)
  --quick-test        Alias for --mode=quick
  --top-n <n>         Show top N results (default: 20)
  --verbose           Enable verbose logging
  -h, --help          Show this help

Example:
  pnpm tsx apps/backend/src/cli/optimize-trailing-stop.ts --quick-test
    `;

const valuesInRange = ({ min, max, step }: { min: number; max: number; step: number }): number[] => {
  const values: number[] = [];
  for (let value = min; value <= max + 0.0001; value += step) values.push(Math.round(value * 100) / 100);
  return values;
};

const configsInRange = (mode: keyof typeof PARAM_RANGES): DirectionalTrailingConfig[] => {
  const ranges = PARAM_RANGES[mode];
  const distances = valuesInRange(ranges.distancePercent);
  const atrMultipliers = valuesInRange(ranges.atrMultiplier);
  return valuesInRange(ranges.activationPercent).flatMap((activationPercent) =>
    distances.flatMap((distancePercent) =>
      atrMultipliers.map((atrMultiplier) => ({ activationPercent, distancePercent, atrMultiplier }))));
};

const gridOf = (mode: SearchMode): DirectionalGrid => {
  if (mode === 'quick') return QUICK_GRID;
  const configs = configsInRange(mode);
  return { long: configs, short: configs };
};

const searchModeOf = (name: string): SearchMode => (name === 'quick' || name === 'full' ? name : 'medium');

const measureRisk = (tradePnls: number[], initialCapital: number): { maxDrawdown: number; sharpeRatio: number } => {
  let equity = initialCapital;
  let peak = equity;
  let maxDrawdown = 0;
  const returns: number[] = [];

  for (const pnl of tradePnls) {
    const equityBefore = equity;
    equity += pnl;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, (peak - equity) / peak);
    if (equityBefore > 0) returns.push(pnl / equityBefore);
  }

  const averageReturn = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - averageReturn) ** 2, 0) / returns.length;
  const deviation = Math.sqrt(variance);
  const sharpeRatio = deviation > 0 ? (averageReturn / deviation) * Math.sqrt(TRADING_DAYS_PER_YEAR) : 0;

  return { maxDrawdown, sharpeRatio };
};

const loadKlines = async (config: TrailingTrialConfig, period: TrialPeriod, logger: SearchLogger) => {
  const { mainInterval, granularInterval } = config;
  logger.info('\nStep 1: Checking and downloading klines...');
  const storedMain = await loadStoredKlines(config, mainInterval, period);
  const storedGranular = await loadStoredKlines(config, granularInterval, period);
  logger.info(`Existing: ${mainInterval}=${storedMain.length}, ${granularInterval}=${storedGranular.length}`);

  if (storedMain.length < MIN_MAIN_KLINES) {
    logger.info(`Downloading ${mainInterval} klines...`);
    await downloadKlines(config, mainInterval, period, logger);
  }

  const expectedGranularKlines = Math.floor((period.end.getTime() - period.start.getTime()) / GRANULAR_INTERVAL_MS);
  if (storedGranular.length < Math.min(expectedGranularKlines * EXPECTED_GRANULAR_SHARE, MAX_REQUIRED_GRANULAR_KLINES)) {
    logger.info(`Downloading ${granularInterval} klines (this may take a while)...`);
    await downloadKlines(config, granularInterval, period, logger);
  }

  logger.info('\nStep 2: Loading klines from database...');
  const main = await loadStoredKlines(config, mainInterval, period);
  const granular = await loadStoredKlines(config, granularInterval, period);
  logger.info(`Loaded: ${main.length} ${mainInterval} klines, ${granular.length} ${granularInterval} klines`);
  requireKlines(main, { interval: mainInterval, minimum: MIN_MAIN_KLINES }, logger);
  requireKlines(granular, { interval: granularInterval, minimum: MIN_GRANULAR_KLINES }, logger);
  return { main, granular };
};

const scoreConfigs = (
  { long, short }: { long: DirectionalTrailingConfig; short: DirectionalTrailingConfig },
  { trades, config, granularIndex }: { trades: BacktestTradeSetup[]; config: TrailingTrialConfig; granularIndex: ReturnType<typeof createGranularPriceIndex> },
): OptimizationResult => {
  const { results, ...summary } = runTrial(trades, { long, short }, config, granularIndex);
  const { maxDrawdown, sharpeRatio } = measureRisk(results.map(({ netPnl }) => netPnl), config.initialCapital);
  const trailingExits = results.filter(({ exitReason }) => exitReason === 'TRAILING_STOP').length;

  return {
    ...summary,
    longConfig: long,
    shortConfig: short,
    totalTrades: trades.length,
    maxDrawdown,
    sharpeRatio,
    trailingExitRate: (trailingExits / trades.length) * 100,
    score: summary.totalPnl * 0.4 + sharpeRatio * 1000 * 0.4 - maxDrawdown * 10000 * 0.2,
  };
};

const reportTopResults = (results: OptimizationResult[], logger: SearchLogger): void => {
  logger.info('\n========== TOP RESULTS ==========\n');
  for (const [index, result] of results.entries()) {
    const { longConfig, shortConfig } = result;
    logger.info(`#${index + 1} Score: ${result.score.toFixed(2)}`);
    logger.info(`  LONG:  Act=${longConfig.activationPercent}% Dist=${longConfig.distancePercent}% ATR=${longConfig.atrMultiplier}`);
    logger.info(`  SHORT: Act=${shortConfig.activationPercent}% Dist=${shortConfig.distancePercent}% ATR=${shortConfig.atrMultiplier}`);
    logger.info(`  PnL: $${result.totalPnl.toFixed(2)} | Win Rate: ${result.winRate.toFixed(1)}% | Sharpe: ${result.sharpeRatio.toFixed(3)} | Max DD: ${(result.maxDrawdown * 100).toFixed(1)}%`);
    logger.info(`  Trailing: ${result.trailingActivations}/${result.totalTrades} activated (${result.trailingExitRate.toFixed(1)}% exits)`);
    logger.info('');
  }
};

const reportBestConfiguration = (best: OptimizationResult | undefined, logger: SearchLogger): void => {
  logger.info('========== BEST CONFIGURATION ==========\n');
  logger.info('Copy this to your auto-trading config:\n');
  logger.info(JSON.stringify({
    trailingStopEnabled: true,
    useAdaptiveTrailing: false,
    long: best?.longConfig,
    short: best?.shortConfig,
  }, null, 2));
};

const runOptimization = async (): Promise<void> => {
  const { values } = parseArgs({
    options: {
      symbol: { type: 'string', default: TRAILING_TRIAL_DEFAULTS.symbol },
      start: { type: 'string', default: DEFAULT_PERIOD.startDate },
      end: { type: 'string', default: DEFAULT_PERIOD.endDate },
      'quick-test': { type: 'boolean', default: false },
      mode: { type: 'string', default: 'medium' },
      'top-n': { type: 'string', default: DEFAULT_TOP_N },
      verbose: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }

  const config: TrailingTrialConfig = { ...TRAILING_TRIAL_DEFAULTS, symbol: values.symbol, startDate: values.start, endDate: values.end };
  const mode = values['quick-test'] ? 'quick' : searchModeOf(values.mode);
  const logger = createSafeLogger({ logLevel: values.verbose ? 'verbose' : 'summary', maxConsoleLines: 1000 });

  logger.info('========== TRAILING STOP OPTIMIZATION ==========');
  logger.info(`Symbol: ${config.symbol} | Period: ${config.startDate} to ${config.endDate}`);
  logger.info(`Capital: $${config.initialCapital} | Position: ${config.capitalPerTrade * 100}% | Leverage: ${config.leverage}x`);

  const { main, granular } = await loadKlines(config, wholeDaysPeriod(config), logger);

  logger.info('\nStep 3: Creating granular price index...');
  const granularIndex = createGranularPriceIndex(granular);
  logger.info(`Index: ${granularIndex.size} entries`);

  logger.info('\nStep 4: Generating trades...');
  const trades = placeTradesAtFixedSteps(main, config, TRADE_PLAN);
  const longTradeCount = trades.filter(({ side }) => side === 'LONG').length;
  logger.info(`Generated ${trades.length} trades (${longTradeCount} LONG, ${trades.length - longTradeCount} SHORT)`);
  if (trades.length === 0) {
    logger.error('No trades generated');
    process.exit(1);
  }

  logger.info('\nStep 5: Generating parameter combinations...');
  const grid = gridOf(mode);
  const totalCombinations = grid.long.length * grid.short.length;
  logger.info(`Testing ${grid.long.length} LONG × ${grid.short.length} SHORT = ${totalCombinations} combinations`);

  logger.info('\nStep 6: Running optimization...');
  const startTime = Date.now();
  const secondsSoFar = (): number => (Date.now() - startTime) / 1000;
  const reportProgress = (processed: number): void => {
    if (processed % PROGRESS_STEP !== 0 && processed !== totalCombinations) return;
    const remaining = (totalCombinations - processed) / (processed / secondsSoFar());
    logger.info(`Progress: ${processed}/${totalCombinations} (${(processed / totalCombinations * 100).toFixed(1)}%) | ETA: ${remaining.toFixed(0)}s`);
  };

  const results: OptimizationResult[] = [];
  for (const long of grid.long) {
    for (const short of grid.short) {
      results.push(scoreConfigs({ long, short }, { trades, config, granularIndex }));
      reportProgress(results.length);
    }
  }
  results.sort((a, b) => b.score - a.score);

  reportTopResults(results.slice(0, Math.max(0, parseInt(values['top-n'], 10) || 0)), logger);
  reportBestConfiguration(results[0], logger);

  logger.info('\n========== OPTIMIZATION COMPLETE ==========');
  logger.info(`Tested ${totalCombinations} combinations in ${secondsSoFar().toFixed(1)}s`);

  logger.close();
  process.exit(0);
};

runOptimization().catch((error: unknown) => {
  console.error('Optimization failed:', error);
  process.exit(1);
});
