import { describe, expect, it } from 'vitest';
import { countCandlesHeld } from '../barsInTrade';

const MINUTE = 60_000;
const ENTRY_CANDLE = 100 * MINUTE;

const candle = (minutesAfterEntryCandle: number) => {
  const openTime = ENTRY_CANDLE + minutesAfterEntryCandle * MINUTE;
  return { openTime, closeTime: openTime + MINUTE - 1 };
};

const NEW_TRADE = { barsInTrade: 0, lastCountedOpenTime: null, openedAt: ENTRY_CANDLE + 2_000 };

describe('countCandlesHeld', () => {
  it('counts the candle the trade opened in, not the ones closed before', () => {
    const closedCandles = [candle(-2), candle(-1), candle(0)];

    expect(countCandlesHeld({ ...NEW_TRADE, closedCandles })).toEqual({ barsInTrade: 1, lastCountedOpenTime: ENTRY_CANDLE });
  });

  it('counts a candle once however many times it is seen', () => {
    const closedCandles = [candle(-1), candle(0)];
    const once = countCandlesHeld({ ...NEW_TRADE, closedCandles });

    expect(countCandlesHeld({ ...NEW_TRADE, ...once, closedCandles })).toEqual(once);
  });

  it('counts the same candle of two markets once', () => {
    expect(countCandlesHeld({ ...NEW_TRADE, closedCandles: [candle(0), candle(0)] }).barsInTrade).toBe(1);
  });

  it('catches up with a candle that was stored late', () => {
    const once = countCandlesHeld({ ...NEW_TRADE, closedCandles: [candle(0)] });

    expect(countCandlesHeld({ ...NEW_TRADE, ...once, closedCandles: [candle(0), candle(1), candle(2)] }).barsInTrade).toBe(3);
  });

  it('does not count again after a restart forgets the last candle', () => {
    const closedCandles = [candle(-1), candle(0), candle(1)];

    expect(countCandlesHeld({ ...NEW_TRADE, barsInTrade: 2, closedCandles })).toEqual({ barsInTrade: 2, lastCountedOpenTime: null });
  });

  it('counts on from an entry at the open of a candle', () => {
    expect(countCandlesHeld({ ...NEW_TRADE, openedAt: ENTRY_CANDLE, closedCandles: [candle(-1), candle(0)] }).barsInTrade).toBe(1);
  });
});
