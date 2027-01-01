import type { TimeInterval } from '@marketmind/types';
import { createHash } from 'crypto';
import { loadBacktestStrategies } from '../../../src/services/backtesting/backtest-strategies.js';
import type { LoadKlines } from '../shared/kline-loader.js';
import { log, logSection } from '../shared/output.js';
import type { ResumableProgress } from '../shared/resumable-progress.js';
import { trackTasks } from '../shared/task-tracker.js';

export interface RankingPlan {
  symbols: string[];
  timeframe: TimeInterval;
  startDate: string;
  endDate: string;
  outputDirectory: string;
}

export interface RankingProgress<Result> {
  completed: string[];
  results: Result[];
}

interface RankingTask<Result> {
  key: string;
  run: () => Promise<Result | null>;
}

interface RankingRun<Result> {
  tasks: RankingTask<Result>[];
  progress: ResumableProgress<RankingProgress<Result>>;
  saveInterval: number;
}

const PLAN_ID_LENGTH = 8;

export const progressFileOf = ({ outputDirectory, ...plan }: RankingPlan, strategyId?: string): string => {
  const planId = createHash('sha256').update(JSON.stringify([plan, strategyId])).digest('hex').slice(0, PLAN_ID_LENGTH);
  return `${outputDirectory}/progress-${plan.timeframe}-${planId}.json`;
};

export const loadStrategyIds = async (): Promise<string[]> => {
  const strategies = await loadBacktestStrategies({});
  return strategies.map(({ metadata }) => metadata.id).toSorted();
};

export const prefetchKlines = async (loadKlines: LoadKlines, { symbols, timeframe }: RankingPlan): Promise<void> => {
  log('\n[Prefetch] Loading klines for all symbols...');
  for (const symbol of symbols) await loadKlines(symbol, timeframe);
};

export const runRankingTasks = async <Result>({ tasks, progress, saveInterval }: RankingRun<Result>): Promise<Result[]> => {
  const { results } = progress.data;
  if (progress.completedCount > 0) log(`\n[Resume] Found ${progress.completedCount}/${tasks.length} completed backtests`);

  logSection('RUNNING BACKTESTS');
  const tracker = trackTasks(tasks.length);

  for (const { key, run } of tasks) {
    if (progress.isCompleted(key)) {
      tracker.skip();
      continue;
    }
    tracker.advance();

    const result = await run();
    if (result) results.push(result);
    progress.complete(key);

    if (!tracker.reached(saveInterval)) continue;
    progress.save();
    log(`  [Progress] ${tracker.describe()}`);
  }

  progress.save();
  log(`\n  Backtests complete: ${results.length} results`);
  return results;
};
