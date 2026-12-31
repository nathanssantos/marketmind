import { parseArgs } from 'util';
import {
  createGranularPriceIndex,
  createSafeLogger,
  type BacktestTradeSetup,
  type DirectionalTrailingConfig,
  type TrailingSimulationResult,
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

type ValidationLogger = ReturnType<typeof createSafeLogger>;

interface ValidationResult extends TrialSummary {
  configName: string;
  totalTrades: number;
  exitReasons: Record<string, number>;
}

const DEFAULT_PERIOD = { startDate: '2025-10-01', endDate: '2025-10-31' };
const MIN_MAIN_KLINES = 20;
const MIN_GRANULAR_KLINES = 100;

const TRADE_PLAN: TrialTradePlan = { minKlines: 10, barsBetweenTrades: 20, barsLeftAtTheEnd: 10, maxBarsInTrade: 50 };

const VALIDATION_TRAILING_CONFIGS: {
  name: string;
  long: DirectionalTrailingConfig;
  short: DirectionalTrailingConfig;
}[] = [
  {
    name: 'Default (100%/88.6%, 30%)',
    long: { activationPercent: 100, distancePercent: 30, atrMultiplier: 2.0 },
    short: { activationPercent: 88.6, distancePercent: 30, atrMultiplier: 2.0 },
  },
  {
    name: 'Conservative (80%/80%, 40%)',
    long: { activationPercent: 80, distancePercent: 40, atrMultiplier: 2.5 },
    short: { activationPercent: 80, distancePercent: 40, atrMultiplier: 2.5 },
  },
  {
    name: 'Aggressive (120%/100%, 20%)',
    long: { activationPercent: 120, distancePercent: 20, atrMultiplier: 1.5 },
    short: { activationPercent: 100, distancePercent: 20, atrMultiplier: 1.5 },
  },
];

const HELP = `
Trailing Stop Backtest Validation

Usage:
  pnpm tsx apps/backend/src/cli/validate-trailing-backtest.ts [options]

Options:
  --symbol <symbol>   Symbol to test (default: BTCUSDT)
  --start <date>      Start date YYYY-MM-DD (default: 2025-01-01)
  --end <date>        End date YYYY-MM-DD (default: 2025-01-31)
  --verbose           Enable verbose logging
  -h, --help          Show this help

Example:
  pnpm tsx apps/backend/src/cli/validate-trailing-backtest.ts --symbol BTCUSDT --verbose
    `;

const loadKlines = async (config: TrailingTrialConfig, period: TrialPeriod, logger: ValidationLogger) => {
  const { mainInterval, granularInterval, startDate, endDate } = config;
  logger.info('Step 1: Checking and downloading missing klines...');
  const storedMain = await loadStoredKlines(config, mainInterval, period);
  const storedGranular = await loadStoredKlines(config, granularInterval, period);
  logger.info(`Existing: ${mainInterval}=${storedMain.length}, ${granularInterval}=${storedGranular.length}`);

  if (storedMain.length < MIN_MAIN_KLINES) {
    logger.info(`Downloading ${mainInterval} klines for ${startDate} to ${endDate}...`);
    await downloadKlines(config, mainInterval, period, logger);
  }
  if (storedGranular.length < MIN_GRANULAR_KLINES) {
    logger.info(`Downloading ${granularInterval} klines for ${startDate} to ${endDate}...`);
    await downloadKlines(config, granularInterval, period, logger);
  }

  logger.info('Step 2: Loading klines from database...');
  const main = await loadStoredKlines(config, mainInterval, period);
  const granular = await loadStoredKlines(config, granularInterval, period);
  logger.info(`Loaded: ${main.length} ${mainInterval} klines, ${granular.length} ${granularInterval} klines`);
  requireKlines(main, { interval: mainInterval, minimum: MIN_MAIN_KLINES, hint: ` (need >= ${MIN_MAIN_KLINES})` }, logger);
  requireKlines(granular, { interval: granularInterval, minimum: MIN_GRANULAR_KLINES, hint: ` (need >= ${MIN_GRANULAR_KLINES})` }, logger);
  return { main, granular };
};

const countExitReasons = (results: TrailingSimulationResult[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const { exitReason } of results) counts[exitReason] = (counts[exitReason] ?? 0) + 1;
  return counts;
};

const describeTrade = ({ id, side, entryPrice }: BacktestTradeSetup, { exitPrice, netPnl, exitReason, trailingState }: TrailingSimulationResult): string =>
  `  ${id}: ${side} | Entry: ${entryPrice.toFixed(2)} | Exit: ${exitPrice.toFixed(2)} | PnL: ${netPnl.toFixed(2)} | Reason: ${exitReason} | Trailing: ${trailingState.isActivated}`;

const reportResults = (results: ValidationResult[], logger: ValidationLogger): void => {
  logger.info('\n========== VALIDATION RESULTS ==========\n');
  for (const result of results) {
    logger.info(`Config: ${result.configName}`);
    logger.info(`  Trades: ${result.totalTrades} | Wins: ${result.wins} | Losses: ${result.losses}`);
    logger.info(`  Win Rate: ${result.winRate.toFixed(1)}%`);
    logger.info(`  Total PnL: $${result.totalPnl.toFixed(2)} | Avg PnL: $${result.avgPnl.toFixed(2)}`);
    logger.info(`  Trailing Activations: ${result.trailingActivations} (${((result.trailingActivations / result.totalTrades) * 100).toFixed(1)}%)`);
    logger.info(`  Exit Reasons: ${JSON.stringify(result.exitReasons)}`);
    logger.info('');
  }
};

const runValidation = async (): Promise<void> => {
  const { values } = parseArgs({
    options: {
      symbol: { type: 'string', default: TRAILING_TRIAL_DEFAULTS.symbol },
      start: { type: 'string', default: DEFAULT_PERIOD.startDate },
      end: { type: 'string', default: DEFAULT_PERIOD.endDate },
      verbose: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  if (values.help) {
    console.log(HELP);
    process.exit(0);
  }

  const config: TrailingTrialConfig = { ...TRAILING_TRIAL_DEFAULTS, symbol: values.symbol, startDate: values.start, endDate: values.end };
  const logger = createSafeLogger({ logLevel: values.verbose ? 'verbose' : 'summary', maxConsoleLines: 500 });

  logger.startRun({
    totalCombinations: VALIDATION_TRAILING_CONFIGS.length,
    symbol: config.symbol,
    period: `${config.startDate} to ${config.endDate}`,
  });

  const { main, granular } = await loadKlines(config, wholeDaysPeriod(config), logger);

  logger.info('Step 3: Creating granular price index...');
  const granularIndex = createGranularPriceIndex(granular);
  logger.info(`Index created: ${granularIndex.size} entries, ${new Date(granularIndex.firstTimestamp).toISOString()} to ${new Date(granularIndex.lastTimestamp).toISOString()}`);

  logger.info('Step 4: Generating mock trades...');
  const trades = placeTradesAtFixedSteps(main, config, TRADE_PLAN);
  logger.info(`Generated ${trades.length} mock trades`);
  if (trades.length === 0) {
    logger.error('No mock trades generated. Check date range and data availability.');
    process.exit(1);
  }

  logger.info('Step 5: Running trailing stop simulations...');
  const results = VALIDATION_TRAILING_CONFIGS.map(({ name, long, short }): ValidationResult => {
    logger.verbose(`Testing config: ${name}`);
    const summary = runTrial(trades, { long, short }, config, granularIndex);
    for (const [index, trade] of trades.entries()) {
      const result = summary.results[index];
      if (result) logger.verbose(describeTrade(trade, result));
    }
    return { ...summary, configName: name, totalTrades: trades.length, exitReasons: countExitReasons(summary.results) };
  });

  reportResults(results, logger);

  const enoughMain = main.length >= MIN_MAIN_KLINES;
  const enoughGranular = granular.length >= MIN_GRANULAR_KLINES;
  const hasIndex = granularIndex.size > 0;
  const everyExitHasReason = results.every(({ exitReasons }) => Object.keys(exitReasons).length > 0);
  const anyTrailingActivated = results.some(({ trailingActivations }) => trailingActivations > 0);
  const anyTrailingExit = results.some(({ exitReasons }) => (exitReasons['TRAILING_STOP'] ?? 0) > 0);

  logger.info('========== VALIDATION CONFLUENCE ==========');
  logger.info(`[${enoughMain ? 'OK' : 'FAIL'}] Main klines loaded: ${main.length}`);
  logger.info(`[${enoughGranular ? 'OK' : 'FAIL'}] Granular klines loaded: ${granular.length}`);
  logger.info(`[${hasIndex ? 'OK' : 'FAIL'}] Granular index created: ${granularIndex.size} entries`);
  logger.info(`[OK] Mock trades generated: ${trades.length}`);
  logger.info(`[${anyTrailingActivated ? 'OK' : 'WARN'}] Trailing stop activated in at least one config`);
  logger.info(`[${everyExitHasReason ? 'OK' : 'FAIL'}] Exit reasons recorded`);
  logger.info(`[${anyTrailingExit ? 'OK' : 'WARN'}] At least one trailing stop exit occurred`);
  logger.info('\n========== VALIDATION COMPLETE ==========');

  if (enoughMain && enoughGranular && hasIndex && everyExitHasReason) {
    logger.info('All critical checks passed. System ready for optimization.');
  } else {
    logger.error('Some checks failed. Review issues above before running optimization.');
    process.exit(1);
  }

  logger.close();
  process.exit(0);
};

runValidation().catch((error: unknown) => {
  console.error('Validation failed:', error);
  process.exit(1);
});
