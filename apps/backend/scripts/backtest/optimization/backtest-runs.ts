import type { BacktestConfig, TimeInterval } from '@marketmind/types';
import { BacktestEngine } from '../../../src/services/backtesting/BacktestEngine.js';
import { createKlineLoader, STEP_BY_STEP_LOG_WITH_COVERAGE } from '../shared/kline-loader.js';
import { log, messageOf } from '../shared/output.js';
import { performanceOf, splitByDirection } from '../shared/performance.js';
import { PRODUCTION_BASE } from './plan.js';
import type { BacktestResultRow, ConfigOverrides, NamedOverrides, RunConfig, RunOutcome } from './types.js';

const MAX_ATTEMPTS = 2;

export interface Series {
  symbol: string;
  timeframe: TimeInterval;
}

export interface NamedOutcome extends RunOutcome {
  name: string;
}

export const loadKlines = createKlineLoader({
  startDate: PRODUCTION_BASE.startDate,
  endDate: PRODUCTION_BASE.endDate,
  loadLog: STEP_BY_STEP_LOG_WITH_COVERAGE,
});

const runOnce = async (config: RunConfig, { symbol, timeframe }: Series): Promise<RunOutcome> => {
  const klines = await loadKlines(symbol, timeframe);
  const { trades, metrics, setupDetections = [] } = await new BacktestEngine().run({ ...config, symbol, interval: timeframe }, klines);
  return { trades, metrics, setupDetections };
};

export const runBacktest = async (config: RunConfig, series: Series): Promise<RunOutcome | null> => {
  const label = `${series.symbol}/${series.timeframe}`;
  for (let attempt = 1; ; attempt++) {
    try {
      return await runOnce(config, series);
    } catch (error) {
      if (attempt === MAX_ATTEMPTS) {
        log(`  [Error] ${label}:`, messageOf(error));
        return null;
      }
      log(`  [Retry] ${label} attempt ${attempt}/${MAX_ATTEMPTS}:`, messageOf(error));
    }
  }
};

export const runBacktestBatch = async (configs: NamedOverrides[], { symbol, timeframe }: Series): Promise<NamedOutcome[]> => {
  try {
    const klines = await loadKlines(symbol, timeframe);
    if (klines.length === 0) return [];

    const nameByConfig = new Map<BacktestConfig, string>(configs.map(({ name, overrides }) => [{ ...PRODUCTION_BASE, ...overrides, symbol, interval: timeframe }, name]));
    const batch = await new BacktestEngine().runBatch([...nameByConfig.keys()], klines);
    return batch.map(({ config, result: { trades, metrics, setupDetections = [] } }) => ({
      name: nameByConfig.get(config)!,
      trades,
      metrics,
      setupDetections,
    }));
  } catch (error) {
    log(`  [BatchError] ${symbol}/${timeframe}:`, messageOf(error));
    return [];
  }
};

interface RunToReport extends Series, Pick<RunOutcome, 'metrics' | 'trades'> {
  stage: string;
  configId: string;
  overrides: ConfigOverrides;
}

export const buildResultRow = ({ stage, configId, overrides, symbol, timeframe, metrics, trades }: RunToReport): BacktestResultRow => {
  const config = { ...PRODUCTION_BASE, ...overrides };
  return {
    stage,
    configId,
    fibLong: config.fibonacciTargetLevelLong,
    fibShort: config.fibonacciTargetLevelShort,
    entryProgress: config.maxFibonacciEntryProgressPercentLong,
    rrLong: config.minRiskRewardRatioLong,
    rrShort: config.minRiskRewardRatioShort,
    symbol,
    timeframe,
    ...performanceOf(metrics),
    ...splitByDirection(trades),
  };
};
