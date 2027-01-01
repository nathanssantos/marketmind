import './shared/environment.js';
import type { TimeInterval } from '@marketmind/types';
import { mkdirSync } from 'fs';
import { BacktestEngine } from '../../src/services/backtesting/BacktestEngine.js';
import { loadStrategyIds, prefetchKlines, progressFileOf, runRankingTasks, type RankingPlan, type RankingProgress } from './ranking/ranking-run.js';
import { writeStrategyRankingReports, type StrategyResult } from './ranking/strategy-ranking-report.js';
import { createKlineLoader, STEP_BY_STEP_LOG_WITH_COVERAGE } from './shared/kline-loader.js';
import { fmt, log, logTitle, messageOf, pct } from './shared/output.js';
import { performanceOf, splitByDirection } from './shared/performance.js';
import { PRODUCTION_FILTERS, PRODUCTION_TRADING } from './shared/production-config.js';
import { reportDirectory } from './shared/report.js';
import { registerProgressFile } from './shared/resumable-progress.js';
import { runScript } from './shared/run-script.js';

const SAVE_INTERVAL = 15;

const argumentOf = (name: string): string | undefined => {
  const prefix = `--${name}=`;
  return process.argv.find((argument) => argument.startsWith(prefix))?.slice(prefix.length);
};

const STRATEGY_FILTER = argumentOf('strategy');

const PLAN: RankingPlan = {
  symbols: (argumentOf('symbols') ?? 'BTCUSDT,ETHUSDT,SOLUSDT').split(',').map((symbol) => symbol.trim()),
  timeframe: (argumentOf('timeframe') ?? '1h') as TimeInterval,
  startDate: argumentOf('start') ?? '2023-02-18',
  endDate: argumentOf('end') ?? '2026-02-18',
  outputDirectory: reportDirectory('strategy-ranking'),
};

const loadKlines = createKlineLoader({ startDate: PLAN.startDate, endDate: PLAN.endDate, loadLog: STEP_BY_STEP_LOG_WITH_COVERAGE });
const openProgress = registerProgressFile<RankingProgress<StrategyResult>>(progressFileOf(PLAN, STRATEGY_FILTER), { completed: [], results: [] });

const backtestStrategy = async (strategyId: string, symbol: string): Promise<StrategyResult | null> => {
  const klines = await loadKlines(symbol, PLAN.timeframe);
  try {
    const { metrics, trades } = await new BacktestEngine().run({
      ...PRODUCTION_TRADING,
      ...PRODUCTION_FILTERS,
      startDate: PLAN.startDate,
      endDate: PLAN.endDate,
      setupTypes: [strategyId],
      symbol,
      interval: PLAN.timeframe,
    }, klines);
    return { strategyId, symbol, ...performanceOf(metrics), ...splitByDirection(trades) };
  } catch (error) {
    log(`  [Error] ${strategyId}/${symbol}: ${messageOf(error)}`);
    return null;
  }
};

const logResult = ({ strategyId, symbol, totalPnlPercent, winRate, totalTrades }: StrategyResult): void => {
  if (totalTrades === 0) return;
  log(`  ${strategyId.padEnd(35)} ${symbol}: ${pct(totalPnlPercent).padStart(10)} | WR ${fmt(winRate).padStart(5)}% | ${totalTrades} trades`);
};

const selectStrategies = async (): Promise<string[]> => {
  const available = await loadStrategyIds();
  if (!STRATEGY_FILTER) return available;
  if (available.includes(STRATEGY_FILTER)) return available.filter((id) => id === STRATEGY_FILTER);

  log(`No strategy named '${STRATEGY_FILTER}' found.`);
  log(`Available: ${available.slice(0, 10).join(', ')}…`);
  process.exit(1);
};

const logPlan = (strategies: string[]): void => {
  logTitle('STRATEGY RANKING - Backtest All Strategies');
  log(`Strategies: ${strategies.length}`);
  log(`Symbols: ${PLAN.symbols.join(', ')}`);
  log(`Timeframe: ${PLAN.timeframe}`);
  log(`Period: ${PLAN.startDate} to ${PLAN.endDate}`);
  log('Config: Production defaults (FUTURES, 1x leverage)');
  log(`Output: ${PLAN.outputDirectory}`);
  log(`Total backtests: ${strategies.length * PLAN.symbols.length}`);
};

const main = async (): Promise<void> => {
  const strategies = await selectStrategies();
  logPlan(strategies);

  mkdirSync(PLAN.outputDirectory, { recursive: true });
  await prefetchKlines(loadKlines, PLAN);

  const tasks = strategies.flatMap((strategyId) => PLAN.symbols.map((symbol) => ({
    key: `${strategyId}:${symbol}`,
    run: async () => {
      const result = await backtestStrategy(strategyId, symbol);
      if (result) logResult(result);
      return result;
    },
  })));
  const results = await runRankingTasks({ tasks, progress: openProgress(), saveInterval: SAVE_INTERVAL });

  writeStrategyRankingReports(results, PLAN);
};

await runScript(main);
