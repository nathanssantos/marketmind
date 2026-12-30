import { STRATEGY_SIGNAL_RULES as RULES } from './constants';
import type { SignalCandle, NativeStrategyId } from './types';

export interface SignalSeries {
  candles: SignalCandle[];
  atr: number[];
  ema: number[];
}

export interface StrategySignalDefinition {
  id: NativeStrategyId;
  targetR: number | null;
  minimumClose: (series: SignalSeries, index: number) => number | null;
}

const highestHighBefore = (candles: SignalCandle[], index: number, lookback: number): number =>
  Math.max(...candles.slice(Math.max(0, index - lookback), index).map((candle) => candle.high));

const isRising = (candle: SignalCandle | undefined): candle is SignalCandle =>
  candle !== undefined && candle.close > candle.open;

const strongCandleBreakout: StrategySignalDefinition = {
  id: 'strong-candle-breakout',
  targetR: null,
  minimumClose: ({ candles, atr, ema }, index) => {
    const candle = candles[index];
    const previousAtr = atr[index - 1];
    const previousEma = ema[index - 1];
    if (!candle || previousAtr === undefined || previousEma === undefined) return null;
    return Math.max(
      candle.open + RULES.STRONG_BODY_ATR_MULTIPLE * previousAtr,
      highestHighBefore(candles, index, RULES.BREAKOUT_LOOKBACK),
      previousEma,
    );
  },
};

const threeCandleMomentum: StrategySignalDefinition = {
  id: 'three-candle-momentum',
  targetR: RULES.THREE_CANDLE_TARGET_R,
  minimumClose: ({ candles, atr, ema }, index) => {
    const candle = candles[index];
    const first = candles[index - 2];
    const atrBeforeFirst = atr[index - 3];
    const previousEma = ema[index - 1];
    if (!candle || atrBeforeFirst === undefined || previousEma === undefined) return null;
    if (!isRising(first) || !isRising(candles[index - 1])) return null;
    return Math.max(
      candle.open,
      first.open + RULES.THREE_CANDLE_ATR_MULTIPLE * atrBeforeFirst,
      previousEma,
    );
  },
};

export const STRATEGY_SIGNAL_DEFINITIONS: readonly StrategySignalDefinition[] = [
  strongCandleBreakout,
  threeCandleMomentum,
];
