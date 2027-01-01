import 'dotenv/config';

process.env.LOG_LEVEL = 'error';

import * as fs from 'fs';
import { MultiWatcherBacktestEngine } from '../services/backtesting/MultiWatcherBacktestEngine';
import { OUTPUT_DIR, ensureDir } from '../utils/runtime-dirs';
import type { WatcherConfig, MultiWatcherBacktestConfig } from '@marketmind/types';
import { TRADING_DEFAULTS, FILTER_DEFAULTS } from '@marketmind/types';
import {
  ENABLED_SETUPS,
  DEFAULT_BACKTEST_PARAMS,
  VOLUME_FILTER_CONFIG,
  formatPercent,
  parseCliArgs,
} from './shared-backtest-config';
import {
  byPnl,
  comparedRunOf,
  countColumn,
  dollars,
  dollarsColumn,
  percentColumn,
  printBanner,
  printTable,
  profitFactorColumn,
  profitFactorText,
  signedDollars,
} from './utils/comparison-report';

interface TestConfig {
  name: string;
  config: Partial<MultiWatcherBacktestConfig>;
  filters: string[];
}

interface TestResult {
  name: string;
  filters: string[];
  pnl: number;
  pnlPct: number;
  trades: number;
  winRate: number;
  profitFactor: number;
  maxDrawdown: number;
  longPnl: number;
  shortPnl: number;
  longTrades: number;
  shortTrades: number;
}

const BASELINE_NAME = 'Baseline (no filters)';

const FILTER_KEYS = [
  'useMtfFilter',
  'useMarketRegimeFilter',
  'useTrendFilter',
  'useDirectionFilter',
  'useMomentumTimingFilter',
  'useStochasticFilter',
  'useAdxFilter',
  'useVolumeFilter',
  'useFundingFilter',
  'useBtcCorrelationFilter',
] as const;

const FILTER_NAMES: Record<typeof FILTER_KEYS[number], string> = {
  useMtfFilter: 'MTF',
  useMarketRegimeFilter: 'Regime',
  useTrendFilter: 'TrendEMA',
  useDirectionFilter: 'Direction',
  useMomentumTimingFilter: 'Momentum',
  useStochasticFilter: 'Stochastic',
  useAdxFilter: 'ADX',
  useVolumeFilter: 'Volume',
  useFundingFilter: 'Funding',
  useBtcCorrelationFilter: 'BtcCorr',
};

const ALL_FILTERS_OFF: Partial<MultiWatcherBacktestConfig> = Object.fromEntries(FILTER_KEYS.map((key) => [key, false]));

const FIBONACCI_TARGET = {
  tpCalculationMode: 'fibonacci',
  fibonacciTargetLevelLong: '1.618',
  fibonacciTargetLevelShort: '1.272',
} as const;

const testConfigOf = (enabledFilters: (typeof FILTER_KEYS)[number][], { withFibonacci }: { withFibonacci: boolean }): TestConfig => {
  const filters = [...enabledFilters.map((key) => FILTER_NAMES[key]), ...(withFibonacci ? ['Fib'] : [])];
  return {
    name: filters.join(' + '),
    config: {
      ...ALL_FILTERS_OFF,
      ...Object.fromEntries(enabledFilters.map((key) => [key, true])),
      ...(withFibonacci ? FIBONACCI_TARGET : { tpCalculationMode: 'default' }),
    },
    filters,
  };
};

const generateAllPairCombinations = (): TestConfig[] => [
  { ...testConfigOf([], { withFibonacci: false }), name: BASELINE_NAME },
  { ...testConfigOf([], { withFibonacci: true }), name: 'Baseline + Fib' },
  ...FILTER_KEYS.flatMap((first, index) => [
    testConfigOf([first], { withFibonacci: true }),
    ...FILTER_KEYS.slice(index + 1).flatMap((second) => [
      testConfigOf([first, second], { withFibonacci: false }),
      testConfigOf([first, second], { withFibonacci: true }),
    ]),
  ]),
];

const printProgress = (current: number, total: number, startTime: number) => {
  const percent = (current / total) * 100;
  const elapsed = (Date.now() - startTime) / 1000;
  const eta = current > 0 ? ((elapsed / current) * (total - current)) : 0;
  const barLength = 30;
  const filled = Math.round((current / total) * barLength);
  const bar = '█'.repeat(filled) + '░'.repeat(barLength - filled);
  process.stdout.write(`\r~ [${bar}] ${current}/${total} (${percent.toFixed(0)}%) ETA: ${eta.toFixed(0)}s    `);
};

async function runOptimization() {
  console.log('> ALL FILTER PAIR COMBINATIONS OPTIMIZER');
  console.log('==========================================\n');

  const { symbol, interval, startDate, endDate } = parseCliArgs();
  const configs = generateAllPairCombinations();

  const watchers: WatcherConfig[] = [
    {
      symbol,
      interval,
      marketType: 'FUTURES',
      setupTypes: [...ENABLED_SETUPS],
    },
  ];

  console.log(`> Symbol: ${symbol}@${interval} (FUTURES)`);
  console.log(`# Period: ${startDate} to ${endDate}`);
  console.log(`> Tests to run: ${configs.length}`);
  console.log(`   • Baseline: 2 configs`);
  console.log(`   • Single filter + Fib: ${FILTER_KEYS.length} configs`);
  console.log(`   • All pairs (with/without Fib): ${FILTER_KEYS.length * (FILTER_KEYS.length - 1)} configs\n`);

  const baseConfig: Omit<MultiWatcherBacktestConfig, 'watchers' | 'startDate' | 'endDate'> = {
    initialCapital: DEFAULT_BACKTEST_PARAMS.initialCapital,
    positionSizePercent: DEFAULT_BACKTEST_PARAMS.positionSizePercent,
    minRiskRewardRatio: TRADING_DEFAULTS.MIN_RISK_REWARD_RATIO,
    setupTypes: [...ENABLED_SETUPS],
    useSharedExposure: true,
    marketType: DEFAULT_BACKTEST_PARAMS.marketType,
    leverage: DEFAULT_BACKTEST_PARAMS.leverage,
    useCooldown: true,
    cooldownMinutes: DEFAULT_BACKTEST_PARAMS.cooldownMinutes,
    trendFilterPeriod: FILTER_DEFAULTS.trendFilterPeriod,
    volumeFilterConfig: VOLUME_FILTER_CONFIG,
  };

  const results: TestResult[] = [];
  const startTime = Date.now();

  for (const [i, testConfig] of configs.entries()) {
    printProgress(i, configs.length, startTime);

    const engine = new MultiWatcherBacktestEngine({
      ...baseConfig,
      ...testConfig.config,
      watchers,
      startDate,
      endDate,
      silent: true,
    });

    const { long, short, avgTradeDuration: _duration, ...run } = comparedRunOf(await engine.run());
    results.push({
      name: testConfig.name,
      filters: testConfig.filters,
      ...run,
      longPnl: long.pnl,
      shortPnl: short.pnl,
      longTrades: long.trades,
      shortTrades: short.trades,
    });
  }

  printProgress(configs.length, configs.length, startTime);
  console.log('\n');

  printResults(results);

  const outputDir = ensureDir(OUTPUT_DIR);

  const outputFile = `${outputDir}/all-pairs-optimization-${symbol}-${interval}-${new Date().toISOString().split('T')[0]}.json`;
  const sortedResults = results.toSorted(byPnl);

  fs.writeFileSync(outputFile, JSON.stringify({
    config: { symbol, interval, startDate, endDate },
    allResults: sortedResults,
    timestamp: new Date().toISOString(),
  }, null, 2));

  console.log(`\n> Results saved to: ${outputFile}`);
  process.exit(0);
}

const PLACE_MARKERS = ['>', '#2', '#2', '#3', '#3'];

const rankLabel = (rank: number): string => `#${rank}`;

const markerOfPlace = (index: number): string => PLACE_MARKERS[index] ?? '  ';

const printAgainstBaseline = (title: string, result: TestResult | undefined, baseline: TestResult): void => {
  if (!result) return;
  console.log(title);
  console.log(`   P&L: ${dollars(result.pnl)} | WR: ${formatPercent(result.winRate)} | PF: ${profitFactorText(result.profitFactor)}`);
  console.log(`   vs Baseline: ${signedDollars(result.pnl - baseline.pnl)}`);
};

const printBestCombination = (best: TestResult, baseline: TestResult): void => {
  printBanner('BEST COMBINATION', 80);
  console.log(`   ${best.name}`);
  console.log(`   P&L: ${dollars(best.pnl)} (${formatPercent(best.pnlPct)})`);
  console.log(`   vs Baseline: ${signedDollars(best.pnl - baseline.pnl)}`);
  console.log(`   WR: ${formatPercent(best.winRate)} | PF: ${profitFactorText(best.profitFactor)} | MaxDD: ${formatPercent(best.maxDrawdown)}`);
  console.log(`   LONG: ${dollars(best.longPnl)} (${best.longTrades}) | SHORT: ${dollars(best.shortPnl)} (${best.shortTrades})`);
};

const printResults = (results: TestResult[]): void => {
  const baseline = results.find(({ name }) => name === BASELINE_NAME);
  if (!baseline) throw new Error('The run without filters is missing, so there is nothing to compare with');
  const ranked = results.toSorted(byPnl);

  printBanner('ALL PAIR COMBINATIONS SORTED BY P&L', 140);
  printTable({
    header: 'Rank  Combination                                      P&L          P&L%    Trades   WinRate    PF    MaxDD    LONG P&L    SHORT P&L   vs Base',
    width: 140,
    rows: ranked.map(({ name, pnl, pnlPct, trades, winRate, profitFactor, maxDrawdown, longPnl, shortPnl }, index) => [
      markerOfPlace(index) + rankLabel(index + 1).padEnd(5) + name.slice(0, 45).padEnd(45),
      dollarsColumn(pnl), percentColumn(pnlPct), countColumn(trades), percentColumn(winRate), profitFactorColumn(profitFactor, 5),
      percentColumn(maxDrawdown, 7), dollarsColumn(longPnl, 11), dollarsColumn(shortPnl, 11), signedDollars(pnl - baseline.pnl).padStart(10),
    ].join(' ')),
  });

  const trendAndAdx = ranked.filter(({ filters }) => filters.includes('TrendEMA') && filters.includes('ADX'));
  printBanner('TRENDEMA + ADX ANALYSIS', 80);
  printAgainstBaseline('> TrendEMA + ADX (no Fib):', trendAndAdx.find(({ filters }) => !filters.includes('Fib')), baseline);
  printAgainstBaseline('\n> TrendEMA + ADX (with Fib):', trendAndAdx.find(({ filters }) => filters.includes('Fib')), baseline);
  printBestCombination(ranked[0] ?? baseline, baseline);

  console.log('\n> TOP 10 COMBINATIONS:');
  for (const [index, { name, pnl, winRate }] of ranked.slice(0, 10).entries()) {
    console.log(`   ${index + 1}. ${name}: ${dollars(pnl)} (${formatPercent(winRate)} WR)`);
  }
};

runOptimization().catch(console.error);
