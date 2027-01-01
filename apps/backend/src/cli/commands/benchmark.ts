import type { BacktestResult } from '@marketmind/types';
import chalk from 'chalk';
import { BacktestEngine } from '../../services/backtesting/BacktestEngine';
import { startSpinner } from '../utils/spinner';

interface ExpectedRange {
  min: number;
  max: number;
}

interface BenchmarkSpec {
  name: string;
  strategy: string;
  symbol: string;
  interval: string;
  expectedWinRate: ExpectedRange;
  expectedProfitFactor: ExpectedRange;
  source: string;
}

type BenchmarkOutcome =
  | { spec: BenchmarkSpec; error: string }
  | { spec: BenchmarkSpec; metrics: BacktestResult['metrics'] };

export interface BenchmarkOptions {
  start: string;
  end: string;
  capital: string;
  verbose: boolean;
  strategy?: string;
}

const BENCHMARKS: BenchmarkSpec[] = [
  {
    name: 'Connors RSI2 Original',
    strategy: 'connors-rsi2-original',
    symbol: 'BTCUSDT',
    interval: '1d',
    expectedWinRate: { min: 70, max: 80 },
    expectedProfitFactor: { min: 1.8, max: 2.5 },
    source: 'QuantifiedStrategies.com - ~75% WR, ~2.08 PF',
  },
];

const BANNER = '═'.repeat(60);

const printBanner = (title: string): void => {
  console.log(chalk.cyan.bold(`\n${BANNER}`));
  console.log(chalk.cyan.bold(title));
  console.log(chalk.cyan.bold(`${BANNER}\n`));
};

const isWithin = (value: number, { min, max }: ExpectedRange): boolean => value >= min && value <= max;

const hasPassed = (outcome: BenchmarkOutcome): boolean =>
  'metrics' in outcome &&
  isWithin(outcome.metrics.winRate, outcome.spec.expectedWinRate) &&
  isWithin(outcome.metrics.profitFactor, outcome.spec.expectedProfitFactor);

const runBenchmark = async (engine: BacktestEngine, spec: BenchmarkSpec, { start, end, capital }: BenchmarkOptions): Promise<BenchmarkOutcome> => {
  const spinner = startSpinner(`Testing ${spec.name}...`);
  try {
    const { metrics } = await engine.run({
      symbol: spec.symbol,
      interval: spec.interval,
      startDate: start,
      endDate: end,
      initialCapital: parseFloat(capital),
      setupTypes: [spec.strategy],
      useAlgorithmicLevels: true,
    });
    const outcome = { spec, metrics };
    if (hasPassed(outcome)) spinner.succeed(chalk.green(`${spec.name}: PASSED`));
    else spinner.warn(chalk.yellow(`${spec.name}: DEVIATION`));
    return outcome;
  } catch (error) {
    spinner.fail(chalk.red(`${spec.name}: ERROR`));
    return { spec, error: error instanceof Error ? error.message : 'Unknown error' };
  }
};

interface PrintedMeasure {
  label: string;
  text: string;
  isExpected: boolean;
  expected: string;
}

const printMeasure = ({ label, text, isExpected, expected }: PrintedMeasure): void => {
  const color = isExpected ? chalk.green : chalk.yellow;
  console.log('  ', chalk.gray(`${label}:`), color(text), chalk.gray(`(expected ${expected})`));
};

const printOutcome = (outcome: BenchmarkOutcome): void => {
  const { spec } = outcome;
  console.log(`${hasPassed(outcome) ? chalk.green('✓ PASS') : chalk.yellow('! DEVIATION')} ${chalk.bold(spec.name)}`);
  if ('error' in outcome) {
    console.log(chalk.red(`   Error: ${outcome.error}`));
    return;
  }

  const { totalTrades, winRate, profitFactor } = outcome.metrics;
  const { expectedWinRate, expectedProfitFactor } = spec;
  console.log(`   ${chalk.gray('Trades:')} ${totalTrades}`);
  printMeasure({
    label: 'Win Rate',
    text: `${winRate.toFixed(2)}%`,
    isExpected: isWithin(winRate, expectedWinRate),
    expected: `${expectedWinRate.min}-${expectedWinRate.max}%`,
  });
  printMeasure({
    label: 'Profit Factor',
    text: profitFactor.toFixed(2),
    isExpected: isWithin(profitFactor, expectedProfitFactor),
    expected: `${expectedProfitFactor.min}-${expectedProfitFactor.max}`,
  });
  console.log(`   ${chalk.gray('Source:')} ${spec.source}`);
  console.log('');
};

const printConclusion = (passedCount: number, totalCount: number): void => {
  console.log(chalk.cyan.bold(BANNER));
  if (passedCount === totalCount) {
    console.log(chalk.green.bold('\n✓ All benchmarks passed! System validation successful.\n'));
    return;
  }
  console.log(chalk.yellow.bold(`\n! ${totalCount - passedCount} benchmark(s) show deviation from expected values.`));
  console.log(chalk.gray('Note: Crypto markets behave differently from equities (benchmark sources).\n'));
  console.log(chalk.gray('Tolerances applied: Win Rate ±5%, Profit Factor ±0.3\n'));
};

export const benchmarkCommand = async (options: BenchmarkOptions): Promise<void> => {
  printBanner('             BACKTEST BENCHMARK VALIDATION SUITE');

  const { strategy } = options;
  const benchmarks = strategy ? BENCHMARKS.filter((benchmark) => benchmark.strategy === strategy) : BENCHMARKS;
  if (benchmarks.length === 0) {
    console.log(chalk.red(`Strategy "${strategy}" not found in benchmarks.`));
    console.log(chalk.gray('Available benchmarks:'));
    for (const benchmark of BENCHMARKS) console.log(chalk.gray(`  - ${benchmark.strategy}`));
    return;
  }

  const engine = new BacktestEngine();
  const outcomes: BenchmarkOutcome[] = [];
  for (const spec of benchmarks) outcomes.push(await runBenchmark(engine, spec, options));

  printBanner('                       RESULTS SUMMARY');
  console.log(chalk.gray(`Period: ${options.start} → ${options.end}`));
  console.log(chalk.gray(`Capital: $${parseFloat(options.capital).toLocaleString()}\n`));

  const passedCount = outcomes.filter(hasPassed).length;
  console.log(`${chalk.bold('Overall:')} ${passedCount}/${outcomes.length} benchmarks passed\n`);
  for (const outcome of outcomes) printOutcome(outcome);
  printConclusion(passedCount, outcomes.length);
};
