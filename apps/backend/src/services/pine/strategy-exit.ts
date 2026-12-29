import { STRATEGY_SIGNAL_DEFINITIONS, STRATEGY_SIGNAL_RULES } from '@marketmind/trading-core';
import { alignToIntervalStart, countOpenTimesBetween, getNextOpenTime, type ExitReason, type PositionSide, type TimeInterval } from '@marketmind/types';

const PINE_MAX_HOLD_CANDLES = 30;
const EXIT_SIGNAL_OF: Record<PositionSide, number> = { LONG: 1, SHORT: -1 };

export const isExitSignalFor = (direction: PositionSide, exitSignal: number | null | undefined): boolean =>
  exitSignal === EXIT_SIGNAL_OF[direction];

export const maxHoldCandlesOf = (strategyId: string): number =>
  STRATEGY_SIGNAL_DEFINITIONS.some(({ id }) => id === strategyId) ? STRATEGY_SIGNAL_RULES.MAX_HOLD_CANDLES : PINE_MAX_HOLD_CANDLES;

interface HeldTrade {
  strategyId: string;
  direction: PositionSide;
  openedAt: number;
}

export const strategyExitReason = ({ trade, exitSignal, lastClosedOpenTime, interval }: {
  trade: HeldTrade;
  exitSignal: number | null;
  lastClosedOpenTime: number;
  interval: TimeInterval;
}): Extract<ExitReason, 'EXIT_SIGNAL' | 'MAX_BARS'> | null => {
  const candlesHeld = countOpenTimesBetween(alignToIntervalStart(trade.openedAt, interval), getNextOpenTime(lastClosedOpenTime, interval), interval);
  if (candlesHeld < 1) return null;
  if (isExitSignalFor(trade.direction, exitSignal)) return 'EXIT_SIGNAL';
  return candlesHeld >= maxHoldCandlesOf(trade.strategyId) ? 'MAX_BARS' : null;
};
