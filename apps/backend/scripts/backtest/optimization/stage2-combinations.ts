import { averageOf, averagePerformanceOf, averagePnlByDirectionOf, byBestScore, sumOf, type AveragePerformance } from '../shared/performance.js';
import { formatEta, log, logSection } from '../shared/output.js';
import { trackTasks, type TaskTracker } from '../shared/task-tracker.js';
import { buildResultRow, runBacktestBatch, type Series } from './backtest-runs.js';
import { PRODUCTION_BASE, SYMBOLS, TIMEFRAMES } from './plan.js';
import type { BacktestResultRow, NamedOverrides, OptimizationProgress, Stage1Analysis } from './types.js';

interface RankedCombination extends AveragePerformance {
  configId: string;
  avgLongPnl: number;
  avgShortPnl: number;
  avgMaxDrawdown: number;
  sample: BacktestResultRow;
}

const combinationsOf = ({ topValues, filterOverrides, swingRange }: Stage1Analysis): NamedOverrides[] => {
  const fibonacciPairs = topValues.fibonacciTargetLevelLong.flatMap((long) =>
    topValues.fibonacciTargetLevelShort.filter((short) => parseFloat(short) <= parseFloat(long)).map((short) => ({ long, short })));
  const riskRewardPairs = topValues.minRiskRewardRatioLong.flatMap((long) =>
    topValues.minRiskRewardRatioShort.map((short) => ({ long, short })));

  return fibonacciPairs.flatMap((fibonacci) =>
    topValues.maxFibonacciEntryProgressPercent.flatMap((entry) =>
      riskRewardPairs.map((riskReward) => ({
        name: `fL${fibonacci.long}-fS${fibonacci.short}-e${entry}-rL${riskReward.long}-rS${riskReward.short}`,
        overrides: {
          ...filterOverrides,
          fibonacciSwingRange: swingRange,
          fibonacciTargetLevelLong: fibonacci.long,
          fibonacciTargetLevelShort: fibonacci.short,
          maxFibonacciEntryProgressPercentLong: entry,
          maxFibonacciEntryProgressPercentShort: entry,
          minRiskRewardRatioLong: riskReward.long,
          minRiskRewardRatioShort: riskReward.short,
        },
      }))));
};

export const groupByEntryProgress = (configs: NamedOverrides[]): Map<number, NamedOverrides[]> =>
  Map.groupBy(configs, ({ overrides }) => overrides.maxFibonacciEntryProgressPercentLong ?? PRODUCTION_BASE.maxFibonacciEntryProgressPercentLong);

const runCombinationsOn = async (
  series: Series,
  combinationsByEntry: Map<number, NamedOverrides[]>,
  progress: OptimizationProgress,
  tracker: TaskTracker,
): Promise<BacktestResultRow[]> => {
  const { symbol, timeframe } = series;
  const taskKeyOf = (configId: string): string => `s2:${configId}:${symbol}:${timeframe}`;
  const newRows: BacktestResultRow[] = [];

  for (const [entry, combinations] of combinationsByEntry) {
    const pending = combinations.filter(({ name }) => !progress.isCompleted(taskKeyOf(name)));
    tracker.advance(combinations.length - pending.length);
    if (pending.length === 0) {
      tracker.advance(combinations.length);
      continue;
    }

    for (const { name, ...outcome } of await runBacktestBatch(pending, series)) {
      const overrides = pending.find((combination) => combination.name === name)?.overrides ?? {};
      const row = buildResultRow({ stage: 'S2', configId: name, overrides, ...series, ...outcome });
      progress.data.stage2Results.push(row);
      newRows.push(row);
      progress.complete(taskKeyOf(name));
    }

    tracker.advance(pending.length);
    progress.save();
    log(`  [Progress] ${tracker.describe()} | batch=${pending.length} entry=${entry}`);
  }

  return newRows;
};

export const runStage2 = async (analysis: Stage1Analysis, progress: OptimizationProgress): Promise<void> => {
  logSection('STAGE 2 - Top Combinations Cross-Product (batched)');

  const combinations = combinationsOf(analysis);
  const combinationsByEntry = groupByEntryProgress(combinations);
  const totalTasks = combinations.length * SYMBOLS.length * TIMEFRAMES.length;
  const tracker = trackTasks(totalTasks);

  log(`  Entry groups: ${combinationsByEntry.size} (${[...combinationsByEntry.keys()].join(', ')})`);
  log(`  Combinations: ${combinations.length} (after filtering fibS > fibL)`);
  log(`  Total backtests: ${totalTasks}`);
  log('  Optimization: batching by maxFibonacciEntryProgressPercent (shared setup detection)');

  for (const symbol of SYMBOLS) {
    const symbolStart = Date.now();
    const newRows: BacktestResultRow[] = [];
    for (const timeframe of TIMEFRAMES) newRows.push(...await runCombinationsOn({ symbol, timeframe }, combinationsByEntry, progress, tracker));
    log(`  [Symbol] ${symbol} done in ${formatEta(Date.now() - symbolStart)} | ${sumOf(newRows, ({ totalTrades }) => totalTrades)} trades`);
  }

  progress.save();
  log(`  Stage 2 complete: ${progress.data.stage2Results.length} results`);
};

export const rankCombinations = (stage2Results: BacktestResultRow[]): RankedCombination[] =>
  [...Map.groupBy(stage2Results, ({ configId }) => configId)]
    .map(([configId, rows]) => ({
      configId,
      ...averagePerformanceOf(rows),
      ...averagePnlByDirectionOf(rows),
      avgMaxDrawdown: averageOf(rows, ({ maxDrawdownPercent }) => maxDrawdownPercent),
      sample: rows[0]!,
    }))
    .toSorted(byBestScore);

export const topCombinationsOf = (stage2Results: BacktestResultRow[], { filterOverrides, swingRange }: Stage1Analysis, count: number): NamedOverrides[] =>
  rankCombinations(stage2Results).slice(0, count).map(({ configId, sample }) => ({
    name: configId,
    overrides: {
      ...filterOverrides,
      fibonacciSwingRange: swingRange,
      fibonacciTargetLevelLong: sample.fibLong,
      fibonacciTargetLevelShort: sample.fibShort,
      maxFibonacciEntryProgressPercentLong: sample.entryProgress,
      maxFibonacciEntryProgressPercentShort: sample.entryProgress,
      minRiskRewardRatioLong: sample.rrLong,
      minRiskRewardRatioShort: sample.rrShort,
    },
  }));
