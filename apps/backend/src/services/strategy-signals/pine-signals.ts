import { signalsFromLevels, STRATEGY_SIGNAL_RULES, type SignalLevels, type StrategySignal } from '@marketmind/trading-core';
import type { Kline, PositionSide } from '@marketmind/types';
import { PineStrategyRunner } from '../pine/PineStrategyRunner';
import type { PineDetectionResult, PineStrategy } from '../pine/types';
import { candleSeriesId } from '../candle-series-key';
import { toSignalCandle, type CandleSeries, type LoadedCandles } from './candles';
import { STRATEGY_SIGNALS_CONFIG } from './constants';

const EXIT_SIGNAL_OF: Record<PositionSide, number> = { LONG: 1, SHORT: -1 };

const runner = new PineStrategyRunner();

interface Detection {
  lastOpenTime: number | undefined;
  results: Promise<PineDetectionResult[]>;
}

const detections = new Map<string, Detection>();

const detectOncePerCandle = (
  strategy: PineStrategy,
  closed: Kline[],
  series: CandleSeries,
): Promise<PineDetectionResult[]> => {
  const key = `${candleSeriesId(series)}:${strategy.metadata.id}`;
  const lastOpenTime = closed.at(-1)?.openTime;
  const known = detections.get(key);
  if (known && known.lastOpenTime === lastOpenTime) return known.results;

  const results = runner.detectSignals(strategy, closed, { primaryTimeframe: series.interval });
  detections.set(key, { lastOpenTime, results });
  results.catch(() => {
    if (detections.get(key)?.results === results) detections.delete(key);
  });
  return results;
};

const levelsOf = (results: PineDetectionResult[], direction: PositionSide): SignalLevels[] =>
  results.flatMap(({ setup, triggerKlineIndex }) => {
    if (setup?.direction !== direction || setup.stopLoss === undefined || triggerKlineIndex === undefined) return [];
    if (triggerKlineIndex < STRATEGY_SIGNAL_RULES.WARMUP_CANDLES) return [];
    return [{ index: triggerKlineIndex, stopLoss: setup.stopLoss, takeProfit: setup.takeProfit ?? null }];
  });

const exitIndexesOf = (results: PineDetectionResult[], direction: PositionSide): ReadonlySet<number> => {
  const exitSignals = results.find((result) => result.exitSignals)?.exitSignals ?? [];
  return new Set(exitSignals.flatMap((value, index) => (value === EXIT_SIGNAL_OF[direction] ? [index] : [])));
};

export const evaluatePineStrategy = async (
  strategy: PineStrategy,
  { closed, forming }: LoadedCandles,
  series: CandleSeries,
): Promise<StrategySignal[]> => {
  const results = await detectOncePerCandle(strategy, closed, series);
  const candles = (forming ? [...closed, forming] : closed).map(toSignalCandle);

  return (['LONG', 'SHORT'] as const).flatMap((direction) =>
    signalsFromLevels({
      strategyId: strategy.metadata.id,
      direction,
      candles,
      levels: levelsOf(results, direction),
      exitIndexes: exitIndexesOf(results, direction),
      maxHoldCandles: STRATEGY_SIGNALS_CONFIG.PINE_MAX_HOLD_CANDLES,
    }),
  );
};
