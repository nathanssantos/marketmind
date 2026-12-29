import {
  evaluateStrategySignals,
  STRATEGY_SIGNAL_INTERVAL,
  type StrategySignal,
  type StrategySignalsResult,
} from '@marketmind/trading-core';
import { INTERVAL_MS } from '@marketmind/types';
import {
  formingOpenTimeAt,
  loadSignalCandles,
  type CandleSeries,
  type LoadedCandles,
} from './candles';
import { toSignalCandle } from '../pine/pine-klines';
import { candleSeriesId } from '../candle-series-key';
import { isNativeStrategy, listPineSignalStrategies } from './catalog';
import { STRATEGY_SIGNALS_CONFIG, type SignalInterval } from './constants';
import { evaluatePineStrategy } from './pine-signals';

export interface ChartSignals extends StrategySignalsResult {
  formingOpenTime: number | null;
}

export interface StrategySignalsRequest extends CandleSeries {
  strategyIds: string[];
}

interface SymbolCache {
  expiresAt: number;
  candles: Promise<LoadedCandles>;
  native?: Promise<StrategySignalsResult>;
  pine: Map<string, Promise<StrategySignal[]>>;
}

const cache = new Map<string, SymbolCache>();

const expiryAt = (interval: SignalInterval, now: number): number =>
  Math.min(now + STRATEGY_SIGNALS_CONFIG.CACHE_MS, formingOpenTimeAt(interval, now) + INTERVAL_MS[interval]);

const symbolCacheOf = (series: CandleSeries, now: number): SymbolCache => {
  const key = candleSeriesId(series);
  const cached = cache.get(key);
  if (cached && cached.expiresAt > now) return cached;

  const entry: SymbolCache = {
    expiresAt: expiryAt(series.interval, now),
    candles: loadSignalCandles(series, now),
    pine: new Map(),
  };
  entry.candles.catch(() => {
    if (cache.get(key) === entry) cache.delete(key);
  });
  cache.set(key, entry);
  return entry;
};

const evaluateNative = async (candles: Promise<LoadedCandles>): Promise<StrategySignalsResult> => {
  const { closed, forming } = await candles;
  return evaluateStrategySignals({
    candles: closed.map(toSignalCandle),
    formingCandle: forming && toSignalCandle(forming),
  });
};

const nativeSignalsOf = async (entry: SymbolCache, strategyIds: string[]): Promise<StrategySignalsResult> => {
  entry.native ??= evaluateNative(entry.candles);
  const { signals, arming } = await entry.native;
  return {
    signals: signals.filter(({ strategyId }) => strategyIds.includes(strategyId)),
    arming: arming.filter(({ strategyId }) => strategyIds.includes(strategyId)),
  };
};

const pineSignalsOf = async (
  entry: SymbolCache,
  series: CandleSeries,
  strategyIds: string[],
): Promise<StrategySignal[]> => {
  const strategies = (await listPineSignalStrategies()).filter(
    ({ metadata }) => strategyIds.includes(metadata.id) && metadata.timeframes.includes(series.interval),
  );
  const candles = await entry.candles;
  const evaluated = await Promise.all(
    strategies.map((strategy) => {
      const known = entry.pine.get(strategy.metadata.id);
      if (known) return known;
      const signals = evaluatePineStrategy(strategy, candles, series);
      entry.pine.set(strategy.metadata.id, signals);
      return signals;
    }),
  );
  return evaluated.flat();
};

export const getStrategySignals = async (
  { strategyIds, ...series }: StrategySignalsRequest,
  now = Date.now(),
): Promise<ChartSignals> => {
  const nativeIds = series.interval === STRATEGY_SIGNAL_INTERVAL ? strategyIds.filter(isNativeStrategy) : [];
  const pineIds = strategyIds.filter((id) => !isNativeStrategy(id));
  if (nativeIds.length + pineIds.length === 0) return { signals: [], arming: [], formingOpenTime: null };

  const entry = symbolCacheOf(series, now);
  const [native, pine, { forming }] = await Promise.all([
    nativeSignalsOf(entry, nativeIds),
    pineIds.length === 0 ? [] : pineSignalsOf(entry, series, pineIds),
    entry.candles,
  ]);

  return {
    signals: [...native.signals, ...pine].sort((a, b) => a.signalTime - b.signalTime),
    arming: native.arming,
    formingOpenTime: forming?.openTime ?? null,
  };
};

export const clearStrategySignalsCache = (): void => cache.clear();
