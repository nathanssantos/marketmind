import type {
  Kline,
  TimeInterval,
  TradingSetup,
} from '@marketmind/types';
import { serializeError } from '../../utils/errors';
import { PineStrategyRunner } from '../pine/PineStrategyRunner';
import { detectionOf, type StrategyPlots } from '../pine/strategy-plots';
import type { PineDetectionResult, PineStrategy } from '../pine/types';

export interface DetectSetupsConfig {
  minConfidence: number;
  minRiskReward: number;
  directionMode?: 'long_only' | 'short_only';
  interval?: TimeInterval;
  maxFibonacciEntryProgressPercentLong?: number;
  maxFibonacciEntryProgressPercentShort?: number;
  fibonacciSwingRange?: 'extended' | 'nearest';
  initialStopMode?: 'fibo_target' | 'nearest_swing';
  silent?: boolean;
}

export interface DetectSetupsResult {
  setup: TradingSetup | null;
  confidence: number;
  strategyId: string;
  rejection?: { reason: string; details?: Record<string, string | number | boolean | null> };
  triggerKlineIndex?: number;
}

export interface DetectSetupsInput {
  klines: Kline[];
  strategies: PineStrategy[];
  currentIndex?: number;
  config: DetectSetupsConfig;
  secondaryKlines?: Record<string, Kline[]>;
  evaluateLastCandle?: (strategy: PineStrategy) => Promise<StrategyPlots>;
}

const DIRECTION_LEFT_OUT = { long_only: 'SHORT', short_only: 'LONG' } as const;

const detectWith = async (
  runner: PineStrategyRunner,
  strategy: PineStrategy,
  currentIndex: number,
  { klines, config: { minConfidence, minRiskReward, interval }, secondaryKlines = {}, evaluateLastCandle }: DetectSetupsInput,
): Promise<PineDetectionResult[]> => {
  const kline = klines[currentIndex];
  if (!evaluateLastCandle || !kline || strategy.metadata.requiresTimeframes.length > 0) {
    return runner.detectSignals(strategy, klines.slice(0, currentIndex + 1), {
      minConfidence,
      minRiskReward,
      ...(interval ? { primaryTimeframe: interval } : {}),
      ...(Object.keys(secondaryKlines).length > 0 ? { secondaryKlines } : {}),
    });
  }

  const detection = detectionOf({
    strategy,
    kline,
    klineIndex: currentIndex,
    plots: await evaluateLastCandle(strategy),
    thresholds: { minConfidence, minRiskReward },
  });
  return detection ? [detection] : [];
};

export const detectSetups = async (input: DetectSetupsInput): Promise<DetectSetupsResult[]> => {
  const { klines, strategies, config: { directionMode }, evaluateLastCandle } = input;
  const currentIndex = input.currentIndex ?? klines.length - 1;
  const isDirectionAllowed = (setup: TradingSetup | null): boolean =>
    !directionMode || setup?.direction !== DIRECTION_LEFT_OUT[directionMode];
  const runner = new PineStrategyRunner();

  const resultsOf = async (strategy: PineStrategy): Promise<DetectSetupsResult[]> => {
    const withoutSetup: DetectSetupsResult = { setup: null, confidence: 0, strategyId: strategy.metadata.id };
    try {
      const detections = await detectWith(runner, strategy, currentIndex, input);
      const current = detections.filter(({ triggerKlineIndex }) => triggerKlineIndex === currentIndex);
      if (current.length === 0) return [withoutSetup];
      return current
        .filter(({ setup }) => isDirectionAllowed(setup))
        .map(({ setup, confidence, triggerKlineIndex }) => ({ setup, confidence, strategyId: strategy.metadata.id, triggerKlineIndex }));
    } catch (error) {
      if (!evaluateLastCandle) throw error;
      return [{ ...withoutSetup, rejection: { reason: 'The strategy failed', details: { error: serializeError(error) } } }];
    }
  };

  const results: DetectSetupsResult[] = [];
  for (const strategy of strategies) results.push(...await resultsOf(strategy));
  return results;
};
