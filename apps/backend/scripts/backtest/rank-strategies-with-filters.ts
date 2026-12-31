import './shared/environment.js';
import { mkdirSync } from 'fs';
import { BacktestEngine } from '../../src/services/backtesting/BacktestEngine.js';
import { FILTER_PRESETS, type FilterPreset } from './ranking/filter-presets.js';
import { writeFilterRankingReports, type PresetResult } from './ranking/filter-ranking-report.js';
import { loadStrategyIds, prefetchKlines, runRankingTasks, type RankingPlan, type RankingProgress } from './ranking/ranking-run.js';
import { createKlineLoader, STEP_BY_STEP_LOG } from './shared/kline-loader.js';
import { log, logTitle, messageOf } from './shared/output.js';
import { performanceOf } from './shared/performance.js';
import { PRODUCTION_TRADING } from './shared/production-config.js';
import { reportDirectory } from './shared/report.js';
import { registerProgressFile } from './shared/resumable-progress.js';
import { runScript } from './shared/run-script.js';

const SAVE_INTERVAL = 30;

const PLAN: RankingPlan = {
  symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'],
  timeframe: '1h',
  startDate: '2023-02-18',
  endDate: '2026-02-18',
  outputDirectory: reportDirectory('strategy-filter-ranking'),
};

const loadKlines = createKlineLoader({ startDate: PLAN.startDate, endDate: PLAN.endDate, loadLog: STEP_BY_STEP_LOG });
const openProgress = registerProgressFile<RankingProgress<PresetResult>>(`${PLAN.outputDirectory}/progress.json`, { completed: [], results: [] });

const backtestPreset = async (strategyId: string, { id: presetId, overrides }: FilterPreset, symbol: string): Promise<PresetResult | null> => {
  const klines = await loadKlines(symbol, PLAN.timeframe);
  try {
    const { metrics } = await new BacktestEngine().run({
      ...PRODUCTION_TRADING,
      ...overrides,
      startDate: PLAN.startDate,
      endDate: PLAN.endDate,
      setupTypes: [strategyId],
      symbol,
      interval: PLAN.timeframe,
    }, klines);
    return { strategyId, presetId, symbol, ...performanceOf(metrics) };
  } catch (error) {
    log(`  [Error] ${strategyId}/${symbol}/${presetId}: ${messageOf(error)}`);
    return null;
  }
};

const logPlan = (strategies: string[], totalBacktests: number): void => {
  logTitle('STRATEGY × FILTER RANKING - Backtest All Strategies with Filter Presets');
  log(`Strategies: ${strategies.length}`);
  log(`Symbols: ${PLAN.symbols.join(', ')}`);
  log(`Timeframe: ${PLAN.timeframe}`);
  log(`Period: ${PLAN.startDate} to ${PLAN.endDate}`);
  log(`Filter presets: ${FILTER_PRESETS.length} (${FILTER_PRESETS.map(({ id }) => id).join(', ')})`);
  log(`Output: ${PLAN.outputDirectory}`);
  log(`Total backtests: ${totalBacktests}`);
};

const main = async (): Promise<void> => {
  const strategies = await loadStrategyIds();
  const tasks = strategies.flatMap((strategyId) => FILTER_PRESETS.flatMap((preset) => PLAN.symbols.map((symbol) => ({
    key: `${strategyId}:${preset.id}:${symbol}`,
    run: () => backtestPreset(strategyId, preset, symbol),
  }))));
  logPlan(strategies, tasks.length);

  mkdirSync(PLAN.outputDirectory, { recursive: true });
  await prefetchKlines(loadKlines, PLAN);

  const results = await runRankingTasks({ tasks, progress: openProgress(), saveInterval: SAVE_INTERVAL });
  const resultsByStrategy = new Map(strategies.map((id) => [id, results.filter(({ strategyId }) => strategyId === id)]));

  writeFilterRankingReports(resultsByStrategy, PLAN);
};

await runScript(main);
