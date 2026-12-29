import { describe, expect, it } from 'vitest';
import { resolveTrailingDistances } from '../volatility';

const PRICE = 100;
const FIXED = { atrMultiplier: 2, minTrailingDistancePercent: 0.002 };

describe('resolveTrailingDistances', () => {
  it.each([
    { atr: 0.3, distances: { atrMultiplier: 2, minTrailingDistancePercent: 0.003 } },
    { atr: 1.5, distances: { atrMultiplier: 2.5, minTrailingDistancePercent: 0.004 } },
    { atr: 3.5, distances: { atrMultiplier: 3.5, minTrailingDistancePercent: 0.006 } },
  ])('widens with an ATR of $atr% when adaptive', ({ atr, distances }) => {
    expect(resolveTrailingDistances({ isAdaptive: true, atr, price: PRICE, fixed: FIXED })).toEqual(distances);
  });

  it('keeps the fixed distances when not adaptive', () => {
    expect(resolveTrailingDistances({ isAdaptive: false, atr: 3.5, price: PRICE, fixed: FIXED })).toEqual(FIXED);
  });

  it('returns only the distances when the fixed ones come inside a larger config', () => {
    const config = { ...FIXED, trailingDistancePercent: 0.4 };

    expect(resolveTrailingDistances({ isAdaptive: false, atr: 3.5, price: PRICE, fixed: config })).toEqual(FIXED);
  });

  it.each([
    { name: 'no ATR', atr: undefined, price: PRICE },
    { name: 'an ATR of zero', atr: 0, price: PRICE },
    { name: 'no price', atr: 1.5, price: 0 },
  ])('keeps the fixed distances with $name', ({ atr, price }) => {
    expect(resolveTrailingDistances({ isAdaptive: true, atr, price, fixed: FIXED })).toEqual(FIXED);
  });
});
