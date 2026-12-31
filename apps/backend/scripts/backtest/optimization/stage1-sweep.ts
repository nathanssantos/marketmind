import { formatEta, log, logSection, pct } from '../shared/output.js';
import { averageOf, sumOf } from '../shared/performance.js';
import { trackTasks, type TaskTracker } from '../shared/task-tracker.js';
import { buildResultRow, loadKlines, runBacktest, type Series } from './backtest-runs.js';
import { PARAMETER_GRID, PRODUCTION_BASE, SWEPT_FILTERS, SWING_RANGES, SYMBOLS, TIMEFRAMES } from './plan.js';
import type { BacktestResultRow, ConfigOverrides, NamedOverrides, OptimizationProgress } from './types.js';

const SAVE_INTERVAL = 10;
const BASELINE: NamedOverrides = { name: 'baseline', overrides: {} };

export const SWEEP_PREFIX = {
  fibonacciTargetLevelLong: 'fibL-',
  fibonacciTargetLevelShort: 'fibS-',
  maxFibonacciEntryProgressPercent: 'entry-',
  minRiskRewardRatioLong: 'rrL-',
  minRiskRewardRatioShort: 'rrS-',
  swingRange: 'swing-',
} as const;

export const filterSweepName = (filter: string, isOn: boolean): string => `filter-${filter}-${isOn}`;

const sweepOf = <Value extends string | number>(prefix: string, values: readonly Value[], overridesOf: (value: Value) => ConfigOverrides): NamedOverrides[] =>
  values.map((value) => ({ name: `${prefix}${value}`, overrides: overridesOf(value) }));

const parameterSweeps = (): NamedOverrides[] => [
  ...sweepOf(SWEEP_PREFIX.fibonacciTargetLevelLong, PARAMETER_GRID.fibonacciTargetLevelLong, (level) => ({ fibonacciTargetLevelLong: level })),
  ...sweepOf(SWEEP_PREFIX.fibonacciTargetLevelShort, PARAMETER_GRID.fibonacciTargetLevelShort, (level) => ({ fibonacciTargetLevelShort: level })),
  ...sweepOf(SWEEP_PREFIX.maxFibonacciEntryProgressPercent, PARAMETER_GRID.maxFibonacciEntryProgressPercent, (percent) => ({
    maxFibonacciEntryProgressPercentLong: percent,
    maxFibonacciEntryProgressPercentShort: percent,
  })),
  ...sweepOf(SWEEP_PREFIX.minRiskRewardRatioLong, PARAMETER_GRID.minRiskRewardRatioLong, (ratio) => ({ minRiskRewardRatioLong: ratio })),
  ...sweepOf(SWEEP_PREFIX.minRiskRewardRatioShort, PARAMETER_GRID.minRiskRewardRatioShort, (ratio) => ({ minRiskRewardRatioShort: ratio })),
];

const filterSweeps = (): NamedOverrides[] =>
  SWEPT_FILTERS.flatMap((filter) => [false, true].map((isOn) => ({ name: filterSweepName(filter, isOn), overrides: { [filter]: isOn } })));

const swingRangeSweeps = (): NamedOverrides[] =>
  sweepOf(SWEEP_PREFIX.swingRange, SWING_RANGES, (swingRange) => ({ fibonacciSwingRange: swingRange }));

const runSweepsOn = async (series: Series, configs: NamedOverrides[], progress: OptimizationProgress, tracker: TaskTracker): Promise<BacktestResultRow[]> => {
  const { symbol, timeframe } = series;
  const newRows: BacktestResultRow[] = [];
  await loadKlines(symbol, timeframe);

  for (const { name, overrides } of configs) {
    const taskKey = `s1:${name}:${symbol}:${timeframe}`;
    if (progress.isCompleted(taskKey)) {
      tracker.skip();
      continue;
    }
    tracker.advance();

    const outcome = await runBacktest({ ...PRODUCTION_BASE, ...overrides }, series);
    if (!outcome) continue;

    const row = buildResultRow({ stage: 'S1', configId: name, overrides, ...series, ...outcome });
    const stageRows = name === BASELINE.name ? progress.data.baselineResults : progress.data.stage1Results;
    stageRows.push(row);
    newRows.push(row);
    progress.complete(taskKey);

    if (!tracker.reached(SAVE_INTERVAL)) continue;
    progress.save();
    log(`  [Progress] ${tracker.describe()}`);
  }

  return newRows;
};

export const runStage1 = async (progress: OptimizationProgress): Promise<void> => {
  logSection('STAGE 1 - Parameter Sensitivity Sweeps');

  const sweeps = [...parameterSweeps(), ...filterSweeps(), ...swingRangeSweeps()];
  const configs = [BASELINE, ...sweeps];
  const totalTasks = configs.length * SYMBOLS.length * TIMEFRAMES.length;
  const tracker = trackTasks(totalTasks);

  log(`  Configs: ${configs.length} (1 baseline + ${sweeps.length} sweeps)`);
  log(`  Symbol-TFs: ${SYMBOLS.length * TIMEFRAMES.length}`);
  log(`  Total backtests: ${totalTasks}`);

  for (const symbol of SYMBOLS) {
    const symbolStart = Date.now();
    const newRows: BacktestResultRow[] = [];
    for (const timeframe of TIMEFRAMES) newRows.push(...await runSweepsOn({ symbol, timeframe }, configs, progress, tracker));

    const trades = sumOf(newRows, ({ totalTrades }) => totalTrades);
    const averagePnl = newRows.length > 0 ? averageOf(newRows, ({ totalPnlPercent }) => totalPnlPercent) : 0;
    log(`  [Symbol] ${symbol} done in ${formatEta(Date.now() - symbolStart)} | ${trades} trades | avg PnL ${pct(averagePnl)}`);
  }

  progress.save();
  log(`  Stage 1 complete: ${progress.data.stage1Results.length} sweep results + ${progress.data.baselineResults.length} baseline results`);
};
