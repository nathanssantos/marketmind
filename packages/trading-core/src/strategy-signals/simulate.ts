import type { PositionSide } from '@marketmind/types';
import { mirrorCandles } from './series';
import type { SignalCandle, SignalLevels, StrategySignal } from './types';

type Exit = Pick<StrategySignal, 'exitTime' | 'exitPrice' | 'exitReason'>;

interface EntryCandidate {
  index: number;
  levelsAt: (entryPrice: number) => { stop: number; target: number | null };
}

interface DirectionalRun {
  strategyId: string;
  direction: PositionSide;
  candles: SignalCandle[];
  candidates: EntryCandidate[];
  maxHoldCandles: number;
  exitIndexes?: ReadonlySet<number>;
}

interface PositionRules {
  entryIndex: number;
  stop: number;
  target: number;
  maxHoldCandles: number;
  exitIndexes: ReadonlySet<number>;
}

interface LevelsRun {
  strategyId: string;
  direction: PositionSide;
  candles: SignalCandle[];
  levels: SignalLevels[];
  maxHoldCandles: number;
  exitIndexes: ReadonlySet<number>;
}

const STILL_OPEN: Exit = { exitTime: null, exitPrice: null, exitReason: null };
const NO_EXIT_SIGNALS: ReadonlySet<number> = new Set();

export const signedPriceFor = (direction: PositionSide): ((price: number) => number) =>
  direction === 'LONG' ? (price) => price : (price) => -price;

const findExit = (
  candles: SignalCandle[],
  { entryIndex, stop, target, maxHoldCandles, exitIndexes }: PositionRules,
): { exit: Exit; lastIndex: number } => {
  const timeLimitIndex = entryIndex + maxHoldCandles - 1;
  for (let index = entryIndex; index < candles.length; index++) {
    const candle = candles[index];
    if (!candle) break;
    const closedAt = (exitPrice: number, exitReason: StrategySignal['exitReason']) => ({
      exit: { exitTime: candle.openTime, exitPrice, exitReason },
      lastIndex: index,
    });
    if (candle.low <= stop) return closedAt(Math.min(candle.open, stop), 'stop');
    if (candle.high >= target) return closedAt(target, 'target');
    if (exitIndexes.has(index)) return closedAt(candle.close, 'signal');
    if (index === timeLimitIndex) return closedAt(candle.close, 'time');
  }
  return { exit: STILL_OPEN, lastIndex: Number.POSITIVE_INFINITY };
};

export const simulateSignals = ({
  strategyId,
  direction,
  candles,
  candidates,
  maxHoldCandles,
  exitIndexes = NO_EXIT_SIGNALS,
}: DirectionalRun): StrategySignal[] => {
  const signedPrice = signedPriceFor(direction);
  const signals: StrategySignal[] = [];
  let busyUntil = -1;

  for (const { index, levelsAt } of candidates) {
    const entryIndex = index + 1;
    const signalCandle = candles[index];
    const entryCandle = candles[entryIndex];
    if (!signalCandle || !entryCandle || entryIndex <= busyUntil) continue;

    const entry = entryCandle.open;
    const { stop, target } = levelsAt(entry);
    const risk = entry - stop;
    if (risk <= 0 || (target !== null && target <= entry)) continue;

    const { exit, lastIndex } = findExit(candles, {
      entryIndex,
      stop,
      target: target ?? Number.POSITIVE_INFINITY,
      maxHoldCandles,
      exitIndexes,
    });
    busyUntil = lastIndex;

    signals.push({
      id: `${strategyId}:${direction}:${signalCandle.openTime}`,
      strategyId,
      direction,
      signalTime: signalCandle.openTime,
      entryTime: entryCandle.openTime,
      entryPrice: signedPrice(entry),
      stopLoss: signedPrice(stop),
      takeProfit: target === null ? null : signedPrice(target),
      exitTime: exit.exitTime,
      exitPrice: exit.exitPrice === null ? null : signedPrice(exit.exitPrice),
      exitReason: exit.exitReason,
      resultR: exit.exitPrice === null ? null : (exit.exitPrice - entry) / risk,
    });
  }

  return signals;
};

export const signalsFromLevels = ({ direction, candles, levels, ...run }: LevelsRun): StrategySignal[] => {
  const signedPrice = signedPriceFor(direction);
  return simulateSignals({
    ...run,
    direction,
    candles: direction === 'LONG' ? candles : mirrorCandles(candles),
    candidates: levels.map(({ index, stopLoss, takeProfit }) => ({
      index,
      levelsAt: () => ({
        stop: signedPrice(stopLoss),
        target: takeProfit === null ? null : signedPrice(takeProfit),
      }),
    })),
  });
};
