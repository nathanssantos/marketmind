import { TIME_MS, type PositionSide } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { maxHoldCandlesOf, strategyExitReason } from '../strategy-exit';

const SIGNAL_CANDLE = Date.UTC(2026, 0, 1);
const ENTRY_CANDLE = SIGNAL_CANDLE + TIME_MS.DAY;
const PINE_LIMIT = 30;

const reasonAfter = ({ candles, exitSignal = null, direction = 'LONG', strategyId = 'hull-ma-trend' }: {
  candles: number;
  exitSignal?: number | null;
  direction?: PositionSide;
  strategyId?: string;
}) =>
  strategyExitReason({
    trade: { strategyId, direction, openedAt: ENTRY_CANDLE + TIME_MS.SECOND },
    exitSignal,
    lastClosedOpenTime: SIGNAL_CANDLE + candles * TIME_MS.DAY,
    interval: '1d',
  });

describe('strategyExitReason', () => {
  it.each([
    { direction: 'LONG', exitSignal: 1, expected: 'EXIT_SIGNAL' },
    { direction: 'LONG', exitSignal: -1, expected: null },
    { direction: 'SHORT', exitSignal: -1, expected: 'EXIT_SIGNAL' },
    { direction: 'SHORT', exitSignal: 1, expected: null },
    { direction: 'LONG', exitSignal: null, expected: null },
  ] as const)('answers $expected for a $direction trade with exit signal $exitSignal', ({ direction, exitSignal, expected }) => {
    expect(reasonAfter({ candles: 5, direction, exitSignal })).toBe(expected);
  });

  it('does not use the exit signal of the candle that opened the trade', () => {
    expect(reasonAfter({ candles: 0, exitSignal: 1 })).toBeNull();
    expect(reasonAfter({ candles: 1, exitSignal: 1 })).toBe('EXIT_SIGNAL');
  });

  it('closes at the end of the last candle allowed', () => {
    expect(reasonAfter({ candles: PINE_LIMIT - 1 })).toBeNull();
    expect(reasonAfter({ candles: PINE_LIMIT })).toBe('MAX_BARS');
  });

  it('gives the 4-hour strategies their own limit', () => {
    expect(maxHoldCandlesOf('strong-candle-breakout')).toBe(42);
    expect(maxHoldCandlesOf('hull-ma-trend')).toBe(PINE_LIMIT);
  });
});
