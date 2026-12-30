import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { calculateBreakevenPrice } from '../breakeven';
import { calculatePnl } from '../pnl';
import { calculateStopPastFees, isStopBehindPrice, placeTrailingStop, resolveTrailingOffset } from '../protectiveStop';

const ENTRY = 100;
const FUTURES_FEES = { marketType: 'FUTURES' } as const;
const LONG_STOP_PAST_FEES = calculateBreakevenPrice({ entryPrice: ENTRY, side: 'LONG' });
const SHORT_STOP_PAST_FEES = calculateBreakevenPrice({ entryPrice: ENTRY, side: 'SHORT' });

const LONG_MOVE = {
  side: 'LONG',
  entryPrice: ENTRY,
  candidateStop: 101,
  currentStop: 99,
  currentPrice: 102,
  offset: 0,
  fees: FUTURES_FEES,
} as const;

const SHORT_MOVE = { ...LONG_MOVE, side: 'SHORT', candidateStop: 99, currentStop: 101, currentPrice: 98 } as const;

describe('resolveTrailingOffset', () => {
  it.each([
    { atr: 0.05, offset: 0.0002 },
    { atr: 0.5, offset: 0.002 },
    { atr: 2, offset: 0.008 },
  ])('scales a fixed offset of 0.2% to $offset with an ATR of $atr%', ({ atr, offset }) => {
    expect(resolveTrailingOffset({ configuredOffset: 0.002, distanceMode: 'fixed', atr, price: ENTRY })).toBeCloseTo(offset, 10);
  });

  it('reads the ATR as a share of the price in auto mode', () => {
    expect(resolveTrailingOffset({ configuredOffset: 0.002, distanceMode: 'auto', atr: 0.3, price: ENTRY })).toBe(0);
    expect(resolveTrailingOffset({ configuredOffset: 0.002, distanceMode: 'auto', atr: 1.5, price: ENTRY })).toBe(0.005);
  });

  it('keeps an offset of zero at zero', () => {
    expect(resolveTrailingOffset({ configuredOffset: 0, distanceMode: 'fixed', atr: 2, price: ENTRY })).toBe(0);
  });

  it('keeps the configured offset when there is no ATR', () => {
    expect(resolveTrailingOffset({ configuredOffset: 0.002, distanceMode: 'auto', atr: undefined, price: ENTRY })).toBe(0.002);
  });
});

describe('calculateStopPastFees', () => {
  it.each(['LONG', 'SHORT'] as const)('pays both taker fees of a %s', (side) => {
    const exitPrice = calculateStopPastFees({ entryPrice: ENTRY, side, fees: FUTURES_FEES });
    const { netPnl } = calculatePnl({ entryPrice: ENTRY, exitPrice, quantity: 1, side, marketType: 'FUTURES', leverage: 1 });

    expect(netPnl).toBeCloseTo(0, 10);
  });

  it('is further from the entry on spot, where fees are higher', () => {
    expect(calculateStopPastFees({ entryPrice: ENTRY, side: 'LONG', fees: { marketType: 'SPOT' } })).toBeGreaterThan(LONG_STOP_PAST_FEES);
  });
});

describe('isStopBehindPrice', () => {
  it('is false for a stop at the price, which would fill at once', () => {
    expect(isStopBehindPrice({ stop: ENTRY, price: ENTRY, side: 'LONG' })).toBe(false);
    expect(isStopBehindPrice({ stop: ENTRY, price: ENTRY, side: 'SHORT' })).toBe(false);
  });
});

describe('placeTrailingStop', () => {
  it('moves the stop to the candidate less the offset', () => {
    expect(placeTrailingStop({ ...LONG_MOVE, offset: 0.002 })).toBeCloseTo(100.798, 10);
    expect(placeTrailingStop({ ...SHORT_MOVE, offset: 0.002 })).toBeCloseTo(99.198, 10);
  });

  it('stops at the entry plus round-trip fees when the offset reaches past it', () => {
    expect(placeTrailingStop({ ...LONG_MOVE, candidateStop: 100.114, offset: 0.002 })).toBe(LONG_STOP_PAST_FEES);
    expect(placeTrailingStop({ ...SHORT_MOVE, candidateStop: 99.886, offset: 0.002 })).toBe(SHORT_STOP_PAST_FEES);
  });

  it('leaves the stop alone while the price has not paid the fees', () => {
    expect(placeTrailingStop({ ...LONG_MOVE, candidateStop: 100.03, currentPrice: 100.08 })).toBeNull();
    expect(placeTrailingStop({ ...SHORT_MOVE, candidateStop: 99.97, currentPrice: 99.92 })).toBeNull();
  });

  it('never moves a stop back', () => {
    expect(placeTrailingStop({ ...LONG_MOVE, currentStop: 101.5 })).toBeNull();
    expect(placeTrailingStop({ ...SHORT_MOVE, currentStop: 98.5 })).toBeNull();
  });

  it('skips a change below 0.1% unless the caller allows smaller steps', () => {
    expect(placeTrailingStop({ ...LONG_MOVE, currentStop: 100.95 })).toBeNull();
    expect(placeTrailingStop({ ...LONG_MOVE, currentStop: 100.95, minChangeRatio: 0 })).toBe(LONG_MOVE.candidateStop);
  });

  it('never lands on the losing side of the entry plus fees, nor past the price', () => {
    const price = fc.double({ min: 50, max: 150, noNaN: true });
    fc.assert(
      fc.property(fc.constantFrom('LONG', 'SHORT'), price, price, fc.double({ min: 0, max: 0.1, noNaN: true }), (side, candidateStop, currentPrice, offset) => {
        const stop = placeTrailingStop({ side, entryPrice: ENTRY, candidateStop, currentPrice, offset, currentStop: null, fees: FUTURES_FEES });
        if (stop === null) return;
        const distance = side === 'LONG' ? 1 : -1;
        expect((stop - calculateStopPastFees({ entryPrice: ENTRY, side, fees: FUTURES_FEES })) * distance).toBeGreaterThanOrEqual(0);
        expect((currentPrice - stop) * distance).toBeGreaterThan(0);
      }),
    );
  });
});
