import type { PositionSide } from '@marketmind/types';
import { STRATEGY_SIGNAL_RULES as RULES } from './constants';
import { STRATEGY_SIGNAL_DEFINITIONS, type SignalSeries, type StrategySignalDefinition } from './definitions';
import { closeEma, mirrorCandles, trueRangeAverage } from './series';
import { signedPriceFor, simulateSignals } from './simulate';
import type { ArmingLevel, SignalCandle, StrategySignal, StrategySignalsResult } from './types';

interface EvaluateOptions {
  candles: SignalCandle[];
  formingCandle?: SignalCandle | undefined;
}

interface DirectionalSeries {
  direction: PositionSide;
  series: SignalSeries;
}

const toSeries = (candles: SignalCandle[]): SignalSeries => ({
  candles,
  atr: trueRangeAverage(candles, RULES.ATR_PERIOD),
  ema: closeEma(candles, RULES.TREND_EMA_PERIOD),
});

const signalsOf = (
  definition: StrategySignalDefinition,
  { direction, series }: DirectionalSeries,
  closedCount: number,
): StrategySignal[] => {
  const candidates = series.candles.slice(0, closedCount).flatMap((candle, index) => {
    const signalAtr = series.atr[index];
    if (index < RULES.WARMUP_CANDLES || signalAtr === undefined) return [];
    const threshold = definition.minimumClose(series, index);
    if (threshold === null || candle.close <= threshold) return [];
    const risk = RULES.STOP_ATR_MULTIPLE * signalAtr;
    const levelsAt = (entry: number) => ({
      stop: entry - risk,
      target: definition.targetR === null ? null : entry + definition.targetR * risk,
    });
    return [{ index, levelsAt }];
  });

  return simulateSignals({
    strategyId: definition.id,
    direction,
    candles: series.candles,
    candidates,
    maxHoldCandles: RULES.MAX_HOLD_CANDLES,
  });
};

const armingLevelsOf = (
  definition: StrategySignalDefinition,
  { direction, series }: DirectionalSeries,
  formingIndex: number,
): ArmingLevel[] => {
  const threshold = definition.minimumClose(series, formingIndex);
  if (threshold === null) return [];
  return [{ strategyId: definition.id, direction, closePrice: signedPriceFor(direction)(threshold) }];
};

export const evaluateStrategySignals = ({ candles, formingCandle }: EvaluateOptions): StrategySignalsResult => {
  if (candles.length <= RULES.WARMUP_CANDLES) return { signals: [], arming: [] };

  const allCandles = formingCandle ? [...candles, formingCandle] : candles;
  const directions: DirectionalSeries[] = [
    { direction: 'LONG', series: toSeries(allCandles) },
    { direction: 'SHORT', series: toSeries(mirrorCandles(allCandles)) },
  ];
  const signals = STRATEGY_SIGNAL_DEFINITIONS.flatMap((definition) =>
    directions.flatMap((directional) => signalsOf(definition, directional, candles.length)),
  );
  if (!formingCandle) return { signals, arming: [] };

  const holding = new Set(
    signals.filter(({ exitReason }) => exitReason === null).map(({ strategyId, direction }) => `${strategyId}:${direction}`),
  );
  const arming = STRATEGY_SIGNAL_DEFINITIONS.flatMap((definition) =>
    directions
      .filter(({ direction }) => !holding.has(`${definition.id}:${direction}`))
      .flatMap((directional) => armingLevelsOf(definition, directional, candles.length)),
  );

  return { signals, arming };
};
