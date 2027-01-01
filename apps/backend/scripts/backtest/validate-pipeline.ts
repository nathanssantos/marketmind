import { withConsoleLog } from './shared/environment.js';
import {
  FILTER_DEFAULTS,
  TRADING_DEFAULTS,
  type BacktestMetrics,
  type BacktestTrade,
  type Kline,
  type MultiWatcherBacktestResult,
} from '@marketmind/types';
import { writeFileSync } from 'fs';
import { join } from 'path';
import { BACKTEST_ENGINE } from '../../src/constants/index.js';
import { BacktestEngine } from '../../src/services/backtesting/BacktestEngine.js';
import { fetchKlinesFromDbWithBackfill } from '../../src/services/backtesting/kline-fetcher.js';
import { MultiWatcherBacktestEngine } from '../../src/services/backtesting/MultiWatcherBacktestEngine.js';
import { getIntervalMs } from '../../src/utils/interval-ms.js';
import { ensureDir, OUTPUT_DIR } from '../../src/utils/runtime-dirs.js';
import { fmt, log, signed } from './shared/output.js';

const STRATEGY_ID = 'connors-rsi2-original';
const SYMBOL = 'BTCUSDT';
const TIMEFRAME = '1h';
const START_DATE = '2025-11-15';
const END_DATE = '2026-05-15';
const OUTPUT_PATH = join(ensureDir(OUTPUT_DIR), 'validate-pipeline-cli.json');

const MIN_KLINES = 1000;
const TOLERANCE = 0.01;
const RULE_WIDTH = 72;
const DOUBLE_RULE = '━'.repeat(RULE_WIDTH);

const CONFIG = {
  symbol: SYMBOL,
  interval: TIMEFRAME,
  startDate: START_DATE,
  endDate: END_DATE,
  initialCapital: TRADING_DEFAULTS.INITIAL_CAPITAL,
  marketType: 'FUTURES' as const,
  leverage: 1,
  marginType: 'CROSSED' as const,
  setupTypes: [STRATEGY_ID],
  maxConcurrentPositions: 1,
  strategyParams: { rsiEntryLong: 25, rsiEntryShort: 75 },
  minConfidence: 50,
  useAlgorithmicLevels: true,
  tpCalculationMode: 'fibonacci' as const,
  fibonacciSwingRange: 'nearest' as const,
  fibonacciTargetLevelLong: FILTER_DEFAULTS.fibonacciTargetLevelLong,
  fibonacciTargetLevelShort: FILTER_DEFAULTS.fibonacciTargetLevelShort,
  minRiskRewardRatioLong: FILTER_DEFAULTS.minRiskRewardRatioLong,
  minRiskRewardRatioShort: FILTER_DEFAULTS.minRiskRewardRatioShort,
  positionSizePercent: FILTER_DEFAULTS.positionSizePercent,
  simulateFundingRates: true,
  simulateLiquidation: true,
  silent: true,
  useMomentumTimingFilter: false,
  useBtcCorrelationFilter: false,
  useVolumeFilter: false,
  useTrendFilter: false,
  useStochasticFilter: false,
  useStochasticRecoveryFilter: false,
  useStochasticHtfFilter: false,
  useStochasticRecoveryHtfFilter: false,
  useAdxFilter: false,
  useMtfFilter: false,
  useMarketRegimeFilter: false,
  useDirectionFilter: false,
  useFundingFilter: false,
  useConfluenceScoring: false,
  useChoppinessFilter: false,
  useVwapFilter: false,
  useBollingerSqueezeFilter: false,
  useSuperTrendFilter: false,
  useSessionFilter: false,
  useFvgFilter: false,
};

interface EngineOutcome {
  metrics: BacktestMetrics;
  trades: BacktestTrade[];
  longCount: number;
  shortCount: number;
}

interface ParityCheck {
  tradesMatch: boolean;
  longMatch: boolean;
  shortMatch: boolean;
  winRateMatch: boolean;
  allMatch: boolean;
}

const outcomeOf = ({ metrics, trades }: Pick<EngineOutcome, 'metrics' | 'trades'>): EngineOutcome => ({
  metrics,
  trades,
  longCount: trades.filter(({ side }) => side === 'LONG').length,
  shortCount: trades.filter(({ side }) => side === 'SHORT').length,
});

const logHeader = (): void => {
  log(DOUBLE_RULE);
  log('Phase 0a — Pipeline smoke test');
  log(DOUBLE_RULE);
  log(`Strategy:  ${STRATEGY_ID}`);
  log(`Symbol:    ${SYMBOL} (FUTURES)`);
  log(`Interval:  ${TIMEFRAME}`);
  log(`Period:    ${START_DATE} → ${END_DATE} (~6 months)`);
  log('Filters:   NONE (clean baseline)');
  log(DOUBLE_RULE);
};

const loadKlines = async (): Promise<Kline[]> => {
  log('\n[1/4] Loading klines from DB (+ smart backfill if needed)…');
  const warmupMs = BACKTEST_ENGINE.EMA200_WARMUP_BARS * getIntervalMs(TIMEFRAME);
  const startTime = new Date(new Date(START_DATE).getTime() - warmupMs);
  const klines = await fetchKlinesFromDbWithBackfill(SYMBOL, TIMEFRAME, 'FUTURES', startTime, new Date(END_DATE));
  log(`      ✓ ${klines.length} klines loaded (incl. ${BACKTEST_ENGINE.EMA200_WARMUP_BARS} warmup bars)`);

  if (klines.length < MIN_KLINES) {
    log(`      ⚠ only ${klines.length} klines — expected ~4380 for 6mo of 1h. Backfill may have failed.`);
    process.exit(1);
  }
  return klines;
};

const timed = async <Result>(run: () => Promise<Result>): Promise<Result> => {
  const startedAt = Date.now();
  const result = await withConsoleLog(run);
  log(`      ✓ completed in ${fmt((Date.now() - startedAt) / 1000, 1)}s`);
  return result;
};

const runSingleEngine = async (klines: Kline[]): Promise<EngineOutcome> => {
  log('\n[2/4] Running BacktestEngine (CLI path)…');
  return outcomeOf(await timed(() => new BacktestEngine().run(CONFIG, klines)));
};

const runMultiWatcherEngine = async (): Promise<MultiWatcherBacktestResult> => {
  log('\n[3/4] Running MultiWatcherBacktestEngine (UI path, single watcher)…');
  const { symbol, interval, ...sharedConfig } = CONFIG;
  return timed(() => new MultiWatcherBacktestEngine({
    ...sharedConfig,
    watchers: [{ symbol, interval, setupTypes: [STRATEGY_ID], marketType: 'FUTURES' }],
    useSharedExposure: false,
  }).run());
};

const logWatcherStats = ({ watcherStats }: MultiWatcherBacktestResult): void => {
  if (watcherStats.length === 0) return;
  log('\nWatcher stats (MultiWatcher):');
  for (const { symbol, totalSetups, tradesExecuted, tradesSkipped, skippedReasons } of watcherStats) {
    log(`  ${symbol}: setups=${totalSetups} executed=${tradesExecuted} skipped=${tradesSkipped}`);
    for (const [reason, count] of Object.entries(skippedReasons)) log(`    - ${reason}: ${count}`);
  }
};

const comparisonLine = (label: string, single: number, multi: number, decimals = 2): string => {
  const delta = multi - single;
  const sign = delta > 0 ? '+' : '';
  const deltaCell = delta === 0 ? '  =' : `${sign}${fmt(delta, decimals)}`;
  return `${label.padEnd(24)}${fmt(single, decimals).padStart(10)}              ${fmt(multi, decimals).padStart(10)}     ${deltaCell}`;
};

const logComparison = (single: EngineOutcome, multi: EngineOutcome): void => {
  log('\n[4/4] Comparison');
  log(DOUBLE_RULE);
  log('Metric                  CLI (BacktestEngine)    UI (MultiWatcher)    Δ');
  log('─'.repeat(RULE_WIDTH));
  log(comparisonLine('Total trades', single.metrics.totalTrades, multi.metrics.totalTrades, 0));
  log(comparisonLine('  LONG', single.longCount, multi.longCount, 0));
  log(comparisonLine('  SHORT', single.shortCount, multi.shortCount, 0));
  log(comparisonLine('Win rate %', single.metrics.winRate, multi.metrics.winRate));
  log(comparisonLine('Total P&L %', single.metrics.totalPnlPercent, multi.metrics.totalPnlPercent));
  log(comparisonLine('Profit factor', single.metrics.profitFactor, multi.metrics.profitFactor));
  log(comparisonLine('Max DD %', single.metrics.maxDrawdownPercent, multi.metrics.maxDrawdownPercent));
  log(comparisonLine('Sharpe ratio', single.metrics.sharpeRatio ?? 0, multi.metrics.sharpeRatio ?? 0));
  log(DOUBLE_RULE);
};

const checkParity = (single: EngineOutcome, multi: EngineOutcome): ParityCheck => {
  const tradesMatch = single.metrics.totalTrades === multi.metrics.totalTrades;
  const longMatch = single.longCount === multi.longCount;
  const shortMatch = single.shortCount === multi.shortCount;
  const winRateMatch = Math.abs(single.metrics.winRate - multi.metrics.winRate) < TOLERANCE;
  return { tradesMatch, longMatch, shortMatch, winRateMatch, allMatch: tradesMatch && longMatch && shortMatch && winRateMatch };
};

const logParityPassed = (single: EngineOutcome, multi: EngineOutcome, setupCount: number): void => {
  log('\n✅ PIPELINE PARITY PASSED — both engines produced identical trade outcomes.');
  log(`   Trades: ${single.metrics.totalTrades} (L=${single.longCount} / S=${single.shortCount}), win rate ${fmt(single.metrics.winRate)}%.`);
  log(`   MultiWatcher.totalSetups=${setupCount} (proves detection is deterministic).`);

  const pnlDelta = multi.metrics.totalPnlPercent - single.metrics.totalPnlPercent;
  if (Math.abs(pnlDelta) <= TOLERANCE) return;
  log(`   P&L delta ${signed(pnlDelta)}% comes from position-sizing`);
  log('   semantics (CLI=fixed-init-capital, UI=current-equity portfolio model).');
};

const logParityFailed = (single: EngineOutcome, multi: EngineOutcome, { tradesMatch, longMatch, shortMatch, winRateMatch }: ParityCheck): void => {
  log('\n❌ PIPELINE PARITY FAILED — engine trade outcomes diverged.');
  if (!tradesMatch) log(`   Trade count: CLI=${single.metrics.totalTrades} vs UI=${multi.metrics.totalTrades}`);
  if (!longMatch) log(`   LONG count: CLI=${single.longCount} vs UI=${multi.longCount}`);
  if (!shortMatch) log(`   SHORT count: CLI=${single.shortCount} vs UI=${multi.shortCount}`);
  if (!winRateMatch) log(`   Win rate: CLI=${single.metrics.winRate} vs UI=${multi.metrics.winRate}`);
};

logHeader();
const startedAt = Date.now();
const klines = await loadKlines();

const single = await runSingleEngine(klines);
const multiWatcherResult = await runMultiWatcherEngine();
const multi = outcomeOf(multiWatcherResult);

logWatcherStats(multiWatcherResult);
logComparison(single, multi);

const parityCheck = checkParity(single, multi);
if (parityCheck.allMatch) logParityPassed(single, multi, multiWatcherResult.watcherStats[0]?.totalSetups ?? 0);
else logParityFailed(single, multi, parityCheck);

writeFileSync(OUTPUT_PATH, JSON.stringify({
  meta: {
    strategy: STRATEGY_ID,
    symbol: SYMBOL,
    interval: TIMEFRAME,
    startDate: START_DATE,
    endDate: END_DATE,
    klineCount: klines.length,
    elapsedMs: Date.now() - startedAt,
    capturedAt: new Date().toISOString(),
    source: 'cli/validate-pipeline.ts',
    parityCheck,
  },
  cli: { metrics: single.metrics, trades: single.trades },
  ui: { metrics: multi.metrics, trades: multi.trades },
  config: CONFIG,
}, null, 2));
log(`\nFull dump → ${OUTPUT_PATH}`);

process.exit(parityCheck.allMatch ? 0 : 1);
