import 'dotenv/config';
import { BACKTEST_TIMEFRAMES, FILTER_DEFAULTS } from '@marketmind/types';
import { MultiWatcherBacktestEngine } from '../services/backtesting/MultiWatcherBacktestEngine';
import type { WatcherConfig, MultiWatcherBacktestConfig } from '@marketmind/types';
import {
  ENABLED_SETUPS,
  DEFAULT_BACKTEST_PARAMS,
  VOLUME_FILTER_CONFIG,
  formatPercent,
  cliArgument,
} from './shared-backtest-config';
import {
  byPnl,
  comparedRunOf,
  countColumn,
  dollars,
  dollarsColumn,
  percentColumn,
  printTable,
  profitFactorColumn,
  profitFactorText,
  signedDollars,
} from './utils/comparison-report';

interface FilterCombination {
  name: string;
  filters: Partial<MultiWatcherBacktestConfig>;
}

interface OptimizationResult {
  rank: number;
  timeframe: string;
  filterComboName: string;
  pnl: number;
  pnlPercent: number;
  trades: number;
  winRate: number;
  profitFactor: number;
  maxDrawdown: number;
  longPnl: number;
  shortPnl: number;
  filteredStats: Record<string, number>;
}

const BASELINE_NAME = 'Baseline (none)';
const TIMEFRAMES = BACKTEST_TIMEFRAMES.filter(tf => ['30m', '1h', '2h', '4h', '6h', '8h'].includes(tf));

const FILTER_SWITCHES = [
  { key: 'useTrendFilter', name: 'TrendEMA' },
  { key: 'useMtfFilter', name: 'MTF' },
  { key: 'useMarketRegimeFilter', name: 'MarketRegime' },
  { key: 'useMomentumTimingFilter', name: 'MomentumTiming' },
  { key: 'useVolumeFilter', name: 'Volume' },
  { key: 'useStochasticFilter', name: 'Stochastic' },
  { key: 'useAdxFilter', name: 'ADX' },
  { key: 'useFundingFilter', name: 'Funding' },
  { key: 'useConfluenceScoring', name: 'Confluence' },
] as const satisfies readonly { key: keyof MultiWatcherBacktestConfig; name: string }[];

const FILTERS_OFF: Partial<MultiWatcherBacktestConfig> = Object.fromEntries(FILTER_SWITCHES.map(({ key }) => [key, false]));

const FILTER_COMBINATIONS: FilterCombination[] = [
  { name: BASELINE_NAME, filters: FILTERS_OFF },
  { name: 'TrendEMA only', filters: { useTrendFilter: true, trendFilterPeriod: 21 }},
  { name: 'MTF only', filters: { useMtfFilter: true }},
  { name: 'MarketRegime only', filters: { useMarketRegimeFilter: true }},
  { name: 'MomentumTiming only', filters: { useMomentumTimingFilter: true }},
  { name: 'Volume only', filters: { useVolumeFilter: true, volumeFilterConfig: VOLUME_FILTER_CONFIG }},
  { name: 'Stochastic only', filters: { useStochasticFilter: true }},
  { name: 'ADX only', filters: { useAdxFilter: true }},
  { name: 'Funding only', filters: { useFundingFilter: true }},
  { name: 'TrendEMA + MTF', filters: { useTrendFilter: true, useMtfFilter: true }},
  { name: 'TrendEMA + MarketRegime', filters: { useTrendFilter: true, useMarketRegimeFilter: true }},
  { name: 'TrendEMA + Volume', filters: { useTrendFilter: true, useVolumeFilter: true, volumeFilterConfig: VOLUME_FILTER_CONFIG }},
  { name: 'MTF + MarketRegime', filters: { useMtfFilter: true, useMarketRegimeFilter: true }},
  { name: 'MTF + Volume', filters: { useMtfFilter: true, useVolumeFilter: true, volumeFilterConfig: VOLUME_FILTER_CONFIG }},
  { name: 'MTF + MomentumTiming', filters: { useMtfFilter: true, useMomentumTimingFilter: true }},
  { name: 'MarketRegime + Volume', filters: { useMarketRegimeFilter: true, useVolumeFilter: true, volumeFilterConfig: VOLUME_FILTER_CONFIG }},
  { name: 'TrendEMA + MTF + MarketRegime', filters: { useTrendFilter: true, useMtfFilter: true, useMarketRegimeFilter: true }},
  { name: 'TrendEMA + MTF + Volume', filters: { useTrendFilter: true, useMtfFilter: true, useVolumeFilter: true, volumeFilterConfig: VOLUME_FILTER_CONFIG }},
  { name: 'TrendEMA + MarketRegime + Volume', filters: { useTrendFilter: true, useMarketRegimeFilter: true, useVolumeFilter: true, volumeFilterConfig: VOLUME_FILTER_CONFIG }},
  { name: 'MTF + MarketRegime + Volume', filters: { useMtfFilter: true, useMarketRegimeFilter: true, useVolumeFilter: true, volumeFilterConfig: VOLUME_FILTER_CONFIG }},
  { name: 'All Basic Filters', filters: { useTrendFilter: true, useMtfFilter: true, useMarketRegimeFilter: true, useVolumeFilter: true, useMomentumTimingFilter: true, volumeFilterConfig: VOLUME_FILTER_CONFIG }},
];

const parseCliArgs = () => ({
  symbol: cliArgument('symbol') ?? 'BTCUSDT',
  startDate: cliArgument('start') ?? '2025-01-01',
  endDate: cliArgument('end') ?? '2026-01-01',
  timeframes: cliArgument('timeframes')?.split(',') ?? TIMEFRAMES,
  validateOnly: process.argv.includes('--validate-only'),
});

const summaryOfFilters = (filteredStats: Record<string, number>): string =>
  Object.entries(filteredStats)
    .filter(([, count]) => count > 0)
    .map(([name, count]) => `${name}=${count}`)
    .join(', ');

const betterDirection = ({ longPnl, shortPnl }: { longPnl: number; shortPnl: number }): string => {
  if (longPnl === shortPnl) return 'EQUAL';
  return longPnl > shortPnl ? 'LONG' : 'SHORT';
};

const createBaseConfig = (): Omit<MultiWatcherBacktestConfig, 'watchers' | 'startDate' | 'endDate'> => ({
  initialCapital: DEFAULT_BACKTEST_PARAMS.initialCapital,
  positionSizePercent: DEFAULT_BACKTEST_PARAMS.positionSizePercent,
  minRiskRewardRatio: 1.0,
  setupTypes: [...ENABLED_SETUPS],
  useSharedExposure: true,
  marketType: 'FUTURES',
  leverage: DEFAULT_BACKTEST_PARAMS.leverage,
  useCooldown: true,
  cooldownMinutes: DEFAULT_BACKTEST_PARAMS.cooldownMinutes,
  ...FILTERS_OFF,
  useBtcCorrelationFilter: false,
  trendFilterPeriod: FILTER_DEFAULTS.trendFilterPeriod,
  tpCalculationMode: 'fibonacci',
  fibonacciTargetLevel: 'auto',
  fibonacciTargetLevelLong: '2',
  fibonacciTargetLevelShort: '1.272',
});

const logSection = (title: string) => {
  console.log(`\n${  '═'.repeat(80)}`);
  console.log(`  ${title}`);
  console.log('═'.repeat(80));
};

const logProgress = (current: number, total: number, name: string) => {
  const percent = ((current / total) * 100).toFixed(1);
  console.log(`[${current}/${total}] (${percent}%) Testing: ${name}`);
};

async function runOptimization() {
  const args = parseCliArgs();

  console.log('');
  logSection('MARKETMIND COMPLETE OPTIMIZATION');
  console.log(`  Symbol: ${args.symbol}`);
  console.log(`  Period: ${args.startDate} to ${args.endDate}`);
  console.log(`  Timeframes: ${args.timeframes.join(', ')}`);
  console.log(`  Filter Combinations: ${FILTER_COMBINATIONS.length}`);
  console.log(`  Total Tests: ${args.timeframes.length * FILTER_COMBINATIONS.length}`);
  console.log(`  Capital: ${dollars(DEFAULT_BACKTEST_PARAMS.initialCapital)}`);
  console.log(`  Leverage: ${DEFAULT_BACKTEST_PARAMS.leverage}x`);
  console.log(`  Setups: ${ENABLED_SETUPS.length}`);

  const results: OptimizationResult[] = [];
  let testIndex = 0;
  const totalTests = args.timeframes.length * FILTER_COMBINATIONS.length;

  for (const timeframe of args.timeframes) {
    logSection(`TIMEFRAME: ${timeframe}`);

    const watchers: WatcherConfig[] = [{
      symbol: args.symbol,
      interval: timeframe,
      marketType: 'FUTURES',
      setupTypes: [...ENABLED_SETUPS],
    }];

    for (const combo of FILTER_COMBINATIONS) {
      testIndex++;
      logProgress(testIndex, totalTests, `${timeframe} | ${combo.name}`);

      const config: MultiWatcherBacktestConfig = {
        ...createBaseConfig(),
        ...combo.filters,
        watchers,
        startDate: args.startDate,
        endDate: args.endDate,
      };

      console.log(`   Filters enabled: ${enabledFilterNames(config)}`);

      try {
        const result = await new MultiWatcherBacktestEngine(config).run();
        const { pnl, pnlPct: pnlPercent, trades, winRate, profitFactor, maxDrawdown, long, short } = comparedRunOf(result);
        const filteredStats = extractFilteredStats(result.watcherStats);
        results.push({
          rank: 0, timeframe, filterComboName: combo.name, pnl, pnlPercent, trades, winRate, profitFactor, maxDrawdown, longPnl: long.pnl, shortPnl: short.pnl, filteredStats,
        });

        console.log(`   ✓ P&L: ${dollars(pnl)} | WR: ${formatPercent(winRate)} | Trades: ${trades}`);
        console.log(`     LONG: ${dollars(long.pnl)} | SHORT: ${dollars(short.pnl)}`);
        const filterSummary = summaryOfFilters(filteredStats);
        if (filterSummary) console.log(`     Filtered: ${filterSummary}`);
      } catch (error) {
        console.error(`   ✗ Error: ${error instanceof Error ? error.message : 'Unknown error'}`);
      }
    }
  }

  printResults(results);
  printRecommendation(results);

  process.exit(0);
}

const enabledFilterNames = (config: Partial<MultiWatcherBacktestConfig>): string =>
  FILTER_SWITCHES.filter(({ key }) => config[key]).map(({ name }) => name).join(', ') || 'none';

function extractFilteredStats(watcherStats: { tradesSkipped: number; skippedReasons?: Record<string, number> }[]): Record<string, number> {
  const stats: Record<string, number> = {};
  for (const ws of watcherStats) {
    if (ws.skippedReasons) {
      for (const [key, value] of Object.entries(ws.skippedReasons)) {
        const cleanKey = key.replace('skipped', '');
        stats[cleanKey] = (stats[cleanKey] ?? 0) + value;
      }
    }
  }
  return stats;
}

function printResults(results: OptimizationResult[]) {
  const sorted = results.toSorted(byPnl);
  sorted.forEach((r, i) => { r.rank = i + 1; });

  logSection('TOP 20 BEST CONFIGURATIONS');
  console.log('');
  printTable({
    header: 'Rank  Timeframe  Config                              P&L         P&L%    Trades   WR%     PF    MaxDD',
    width: 110,
    rows: sorted.slice(0, 20).map(({ rank, timeframe, filterComboName, pnl, pnlPercent, trades, winRate, profitFactor, maxDrawdown }) => [
      `#${rank}`.padStart(4), '', timeframe.padEnd(9), '', filterComboName.slice(0, 30).padEnd(30), '',
      dollarsColumn(pnl), percentColumn(pnlPercent), countColumn(trades), percentColumn(winRate, 7), profitFactorColumn(profitFactor, 5), percentColumn(maxDrawdown, 7),
    ].join(' ')),
  });

  logSection('BEST BY TIMEFRAME');
  console.log('');

  for (const tf of [...new Set(results.map(r => r.timeframe))]) {
    const tfResults = sorted.filter(r => r.timeframe === tf);
    const best = tfResults[0];
    if (best) {
      console.log(`  ${tf.padEnd(5)}: ${best.filterComboName.padEnd(30)} P&L: ${dollars(best.pnl)} | WR: ${formatPercent(best.winRate)} | Trades: ${best.trades}`);
    }
  }

  logSection('LONG vs SHORT ANALYSIS');
  console.log('');
  printTable({
    header: 'Config                              LONG P&L     SHORT P&L    Better Direction',
    width: 90,
    rows: sorted.slice(0, 10).map((result) =>
      `  ${result.filterComboName.slice(0, 30).padEnd(30)}  ${dollarsColumn(result.longPnl)}   ${dollarsColumn(result.shortPnl)}   ${betterDirection(result)}`),
  });
}

function printRecommendation(results: OptimizationResult[]) {
  const sorted = results.toSorted(byPnl);
  const best = sorted[0];

  if (!best) {
    console.log('\nNo results to analyze.');
    return;
  }

  logSection('RECOMMENDED CONFIGURATION FOR PRODUCTION');
  console.log('');
  console.log(`  Timeframe: ${best.timeframe}`);
  console.log(`  Filters: ${best.filterComboName}`);
  console.log('');
  console.log('  Expected Performance:');
  console.log(`    P&L: ${dollars(best.pnl)} (${formatPercent(best.pnlPercent)})`);
  console.log(`    Win Rate: ${formatPercent(best.winRate)}`);
  console.log(`    Profit Factor: ${profitFactorText(best.profitFactor)}`);
  console.log(`    Max Drawdown: ${formatPercent(best.maxDrawdown)}`);
  console.log(`    Total Trades: ${best.trades}`);
  console.log('');
  console.log('  Directional Performance:');
  console.log(`    LONG: ${dollars(best.longPnl)}`);
  console.log(`    SHORT: ${dollars(best.shortPnl)}`);

  const baseline = results.find(r => r.filterComboName === BASELINE_NAME && r.timeframe === best.timeframe);
  if (baseline && baseline.pnl !== best.pnl) {
    const improvement = best.pnl - baseline.pnl;
    console.log('');
    console.log(`  vs Baseline (no filters):`);
    console.log(`    Improvement: ${signedDollars(improvement)}`);
  }

  console.log('');
  console.log('  Config to apply in auto-trading:');
  console.log(`    interval: '${best.timeframe}'`);

  for (const line of filterConfigLines(best.filterComboName)) console.log(`    ${line}`);

  console.log(`\n${  '═'.repeat(80)}`);
}

function filterConfigLines(comboName: string): string[] {
  const combo = FILTER_COMBINATIONS.find(({ name }) => name === comboName);
  if (!combo) return ['// Unknown configuration'];
  const lines = FILTER_SWITCHES.filter(({ key }) => combo.filters[key]).map(({ key }) => `${key}: true,`);
  return lines.length > 0 ? lines : ['// All filters disabled (baseline)'];
}

runOptimization().catch(console.error);
