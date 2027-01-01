import { GranularPriceIndex } from '../../../src/services/backtesting/trailing-stop-backtest/GranularPriceIndex.js';
import { log, logSection } from '../shared/output.js';
import { trackTasks, type TaskTracker } from '../shared/task-tracker.js';
import { loadKlines, runBacktestBatch, type Series } from './backtest-runs.js';
import { SYMBOLS, TIMEFRAMES } from './plan.js';
import { groupByEntryProgress, topCombinationsOf } from './stage2-combinations.js';
import { simulateTrailingStop, tradesToSimulate, trailingStopCombos, type TrailingStopTrial } from './trailing-stop-simulation.js';
import type { NamedOverrides, OptimizationProgress, RunOutcome, Stage1Analysis, TrailingStopCombo } from './types.js';

const BASE_CONFIG_COUNT = 5;
const SAVE_INTERVAL = 50;

interface Stage3Run {
  baseConfigs: NamedOverrides[];
  combos: TrailingStopCombo[];
  progress: OptimizationProgress;
  tracker: TaskTracker;
}

type TrialBase = Omit<TrailingStopTrial, 'combo' | 'tradeSetups'>;

const simulateCombos = (outcome: RunOutcome | undefined, trial: TrialBase, { combos, progress, tracker }: Stage3Run): void => {
  if (!outcome || outcome.trades.length === 0) {
    tracker.skip(combos.length);
    return;
  }

  const { baseConfigId, symbol, timeframe } = trial;
  const tradeSetups = tradesToSimulate(outcome, symbol);

  for (const combo of combos) {
    const taskKey = `s3:${baseConfigId}:${combo.name}:${symbol}:${timeframe}`;
    if (progress.isCompleted(taskKey)) {
      tracker.skip();
      continue;
    }
    tracker.advance();

    progress.data.stage3Results.push(simulateTrailingStop({ ...trial, combo, tradeSetups }));
    progress.complete(taskKey);

    if (!tracker.reached(SAVE_INTERVAL)) continue;
    progress.save();
    log(`  [Progress] ${tracker.describe()}`);
  }
};

const runTrailingStopsOn = async (series: Series, run: Stage3Run): Promise<void> => {
  const klines = await loadKlines(series.symbol, series.timeframe);
  if (klines.length === 0) {
    run.tracker.skip(run.baseConfigs.length * run.combos.length);
    return;
  }

  const granularIndex = new GranularPriceIndex(klines);
  for (const configs of groupByEntryProgress(run.baseConfigs).values()) {
    const outcomes = await runBacktestBatch(configs, series);
    const outcomesByName = new Map(outcomes.map((outcome) => [outcome.name, outcome]));
    for (const { name: baseConfigId } of configs) {
      simulateCombos(outcomesByName.get(baseConfigId), { baseConfigId, granularIndex, ...series }, run);
    }
  }
};

export const runStage3 = async (analysis: Stage1Analysis, progress: OptimizationProgress): Promise<void> => {
  logSection('STAGE 3 - Trailing Stop Optimization');

  const baseConfigs = topCombinationsOf(progress.data.stage2Results, analysis, BASE_CONFIG_COUNT);
  log(`  Top configs from Stage 2: ${baseConfigs.length}`);
  for (const { name } of baseConfigs) log(`    - ${name}`);

  const combos = trailingStopCombos();
  const totalTasks = baseConfigs.length * combos.length * SYMBOLS.length * TIMEFRAMES.length;
  const run: Stage3Run = { baseConfigs, combos, progress, tracker: trackTasks(totalTasks) };

  log(`  Trailing stop combos: ${combos.length}`);
  log(`  Total simulations: ${totalTasks}`);
  log(`  Entry progress groups: ${groupByEntryProgress(baseConfigs).size} (batched from ${baseConfigs.length} configs)`);

  for (const symbol of SYMBOLS) {
    for (const timeframe of TIMEFRAMES) await runTrailingStopsOn({ symbol, timeframe }, run);
  }

  progress.save();
  log(`  Stage 3 complete: ${progress.data.stage3Results.length} results`);
};
