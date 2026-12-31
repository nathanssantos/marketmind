import type { BacktestConfig, BacktestResult, Kline, TradingSetup } from '@marketmind/types';
import { TRPCError } from '@trpc/server';
import { generateEntityId } from '../../utils/id';
import type { PineStrategy } from '../pine/types';
import { SetupDetectionService, type DetectedSetups } from '../setup-detection/SetupDetectionService';
import { loadCandles, loadRequiredTimeframes, warmupStartOf, type BacktestSeries } from './backtest-candles';
import { backtestRulesOf } from './backtest-rules';
import { BacktestSimulation, type SimulationResult } from './backtest-simulation';
import { loadBacktestStrategies } from './backtest-strategies';
import type { BacktestProgressReporter } from './BacktestProgressReporter';
import { EntryFilterCandles } from './entry-filter-candles';
import { calculateBacktestMetrics } from './metrics-calculator';

const MIN_WARMUP_CANDLES = 50;
const WARMUP_BUFFER = 1.5;

interface FinishedRun {
  config: BacktestConfig;
  detected: DetectedSetups;
  klines: Kline[];
  simulation: SimulationResult;
  startedAt: number;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'Unknown error');

const internalError = (context: string, cause: unknown): TRPCError =>
  new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: `${context}: ${messageOf(cause)}`, cause });

const seriesOf = (config: BacktestConfig): BacktestSeries => ({
  symbol: config.symbol,
  interval: config.interval,
  marketType: config.marketType ?? 'FUTURES',
  period: config,
});

const countByType = (setups: TradingSetup[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const { type } of setups) counts[type] = (counts[type] ?? 0) + 1;
  return counts;
};

const warmupCandlesOf = (strategies: PineStrategy[], trendFilterPeriod = 0): number => {
  const periods = strategies.flatMap(({ metadata }) => Object.values(metadata.parameters).map((parameter) => parameter.default));
  const longestPeriod = Math.max(MIN_WARMUP_CANDLES, trendFilterPeriod, ...periods);
  const warmup = Math.ceil(longestPeriod * WARMUP_BUFFER);
  console.log(`[Backtest] Calculated warmup period: ${warmup} (max period: ${longestPeriod})`);
  return warmup;
};

const loadBacktestCandles = async (config: BacktestConfig): Promise<Kline[]> => {
  const series = seriesOf(config);
  console.log('[Backtest] Including warmup period for EMA200:', warmupStartOf(series).toISOString(), 'to', config.startDate);

  const klines = await loadCandles(series);
  const startsAt = new Date(config.startDate).getTime();
  const warmupCandles = klines.filter(({ openTime }) => openTime < startsAt).length;
  console.log('[Backtest] Fetched', klines.length, 'klines (', warmupCandles, 'warmup bars for EMA200)');

  if (klines.length === 0) {
    throw new TRPCError({ code: 'NOT_FOUND', message: 'No historical data available for the specified period' });
  }
  return klines;
};

const loadStrategiesOf = async (config: BacktestConfig): Promise<PineStrategy[]> => {
  const { setupTypes = [] } = config;
  console.log('[Backtest] Dynamic setups:', setupTypes);
  if (setupTypes.length === 0) return [];
  return (await loadBacktestStrategies(config)).filter(({ metadata }) => setupTypes.includes(metadata.id));
};

const scanForSetups = async (config: BacktestConfig, klines: Kline[]): Promise<DetectedSetups> => {
  const strategies = await loadStrategiesOf(config);
  const detection = new SetupDetectionService({
    strategyParams: config.strategyParams,
    primaryTimeframe: config.interval,
    secondaryKlines: await loadRequiredTimeframes(strategies, seriesOf(config)),
  });
  for (const strategy of strategies) detection.loadPineStrategy(strategy);

  const startIndex = warmupCandlesOf(strategies, backtestRulesOf(config).trendFilterPeriod);
  try {
    const detected = await detection.detectSetupsWithExitSignals(klines, startIndex, klines.length - 1);
    console.log('[Backtest] Detected', detected.setups.length, 'setups', countByType(detected.setups));
    return detected;
  } catch (error) {
    console.error('[Backtest] Error detecting setups:', error);
    throw internalError('Setup detection failed', error);
  }
};

const tradableSetupsOf = (setups: TradingSetup[], config: BacktestConfig): TradingSetup[] => {
  const startsAt = new Date(config.startDate).getTime();
  const minConfidence = backtestRulesOf(config).minConfidence ?? 0;
  const tradable = setups.filter(({ openTime, confidence }) => openTime >= startsAt && (minConfidence <= 0 || confidence >= minConfidence));
  console.log('[Backtest] Filtered to', tradable.length, 'tradable setups since', config.startDate, `(min confidence: ${minConfidence}%)`);
  return tradable;
};

const resultOf = ({ config, detected, klines, simulation, startedAt }: FinishedRun): BacktestResult => {
  const { trades, maxDrawdown, equityCurve } = simulation;
  const endedAt = Date.now();
  return {
    id: generateEntityId(),
    config,
    trades,
    metrics: calculateBacktestMetrics(trades, config.initialCapital, maxDrawdown),
    equityCurve,
    startTime: new Date(startedAt).toISOString(),
    endTime: new Date(endedAt).toISOString(),
    duration: endedAt - startedAt,
    status: 'COMPLETED',
    setupDetections: detected.setups,
    klines,
  };
};

const logResult = ({ duration, metrics, trades }: BacktestResult, { skipped, equity }: SimulationResult): void => {
  console.log('[Backtest] Completed in', (duration / 1000).toFixed(2), 'seconds');
  console.log('[Backtest] Skip reasons:', skipped);
  console.log('[Backtest] Results:', {
    trades: trades.length,
    winRate: `${metrics.winRate.toFixed(2)}%`,
    totalPnl: `${metrics.totalPnl.toFixed(2)} USDT (${metrics.totalPnlPercent.toFixed(2)}%)`,
    finalEquity: `${equity.toFixed(2)} USDT`,
    maxDrawdown: `${metrics.maxDrawdown.toFixed(2)} USDT (${metrics.maxDrawdownPercent.toFixed(2)}%)`,
    profitFactor: metrics.profitFactor.toFixed(2),
  });
};

export class BacktestEngine {
  async run(config: BacktestConfig, preloadedKlines: Kline[] = [], reporter?: BacktestProgressReporter): Promise<BacktestResult> {
    const startedAt = Date.now();
    try {
      console.log('[Backtest] Starting backtest for', config.symbol, config.interval, 'from', config.startDate, 'to', config.endDate);

      reporter?.setPhase('fetchingKlines', 1);
      const klines = preloadedKlines.length > 0 ? preloadedKlines : await loadBacktestCandles(config);
      reporter?.tick(1);

      reporter?.setPhase('detectingSetups', 1);
      const detected = await scanForSetups(config, klines);
      reporter?.tick(1);

      const setups = tradableSetupsOf(detected.setups, config);
      reporter?.setPhase('simulating', setups.length);
      const entryFilterCandles = new EntryFilterCandles(config);
      const simulation = await new BacktestSimulation({ config, setups, klines, exitSignalsMap: detected.exitSignalsMap, entryFilterCandles, reporter }).run();

      reporter?.setPhase('computingMetrics', 1);
      const result = resultOf({ config, detected, klines, simulation, startedAt });
      reporter?.tick(1);

      logResult(result, simulation);
      return result;
    } catch (error) {
      console.error('[Backtest] Error during backtest:', error);
      throw internalError('Backtest failed', error);
    }
  }

  async runBatch(configs: BacktestConfig[], klines: Kline[]): Promise<{ config: BacktestConfig; result: BacktestResult }[]> {
    const [baseConfig] = configs;
    if (!baseConfig) return [];

    const detected = await scanForSetups(baseConfig, klines);
    const setups = tradableSetupsOf(detected.setups, baseConfig);
    const entryFilterCandles = new EntryFilterCandles(baseConfig);

    const results: { config: BacktestConfig; result: BacktestResult }[] = [];
    for (const config of configs) {
      const startedAt = Date.now();
      try {
        const simulation = await new BacktestSimulation({ config, setups, klines, exitSignalsMap: detected.exitSignalsMap, entryFilterCandles }).run();
        results.push({ config, result: resultOf({ config, detected, klines, simulation, startedAt }) });
      } catch (error) {
        console.warn('[Backtest] A configuration of the batch failed and was left out:', messageOf(error));
      }
    }
    return results;
  }
}
