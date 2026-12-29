import { describe, expect, it } from 'vitest';
import { candlesOf, line } from '../../../__tests__/helpers/candles';
import { klinesClosedBy } from '../external-klines';

const KLINES = candlesOf(line({ count: 10, from: 1, step: 1 }), { interval: '1h' });

describe('klinesClosedBy', () => {
  it('leaves out the candle still open at that time', () => {
    const openCandle = KLINES[5]!;

    expect(klinesClosedBy(KLINES, { closeTime: openCandle.closeTime - 1, limit: 100 })).toEqual(KLINES.slice(0, 5));
  });

  it('keeps the candle that closes at that very time', () => {
    expect(klinesClosedBy(KLINES, { closeTime: KLINES[5]!.closeTime, limit: 100 })).toEqual(KLINES.slice(0, 6));
  });

  it('keeps only the newest ones up to the limit', () => {
    expect(klinesClosedBy(KLINES, { closeTime: KLINES[5]!.closeTime, limit: 2 })).toEqual(KLINES.slice(4, 6));
  });

  it('is empty when nothing had closed yet', () => {
    expect(klinesClosedBy(KLINES, { closeTime: 0, limit: 100 })).toEqual([]);
  });
});
