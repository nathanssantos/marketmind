import type { TimeInterval } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { cooldownCandles, cooldownEndsAt, isCoolingDown } from '../cooldown';

const at = (time: string) => Date.parse(`2026-05-06T${time}Z`);

describe('cooldownCandles', () => {
  it.each<[TimeInterval, number | undefined, number]>([
    ['1m', undefined, 15],
    ['5m', undefined, 3],
    ['15m', undefined, 1],
    ['1h', undefined, 1],
    ['1d', undefined, 1],
    ['1h', 90, 2],
    ['1h', 0, 0],
  ])('on %s with a setting of %s minutes is %s', (interval, cooldownMinutes, candles) => {
    expect(cooldownCandles({ interval, cooldownMinutes })).toBe(candles);
  });
});

describe('cooldownEndsAt', () => {
  it('skips the closes that follow, whatever the moment inside the candle', () => {
    expect(cooldownEndsAt({ startedAt: at('10:00:05'), interval: '1h' })).toBe(at('12:00:00'));
    expect(cooldownEndsAt({ startedAt: at('10:59:59'), interval: '1h' })).toBe(at('12:00:00'));
  });

  it('counts calendar candles', () => {
    expect(cooldownEndsAt({ startedAt: at('10:00:00'), interval: '1M' })).toBe(Date.parse('2026-07-01T00:00:00Z'));
  });
});

describe('isCoolingDown', () => {
  it.each([
    ['09:59:59', false],
    ['10:30:00', false],
    ['10:30:01', true],
    ['11:00:00', true],
    ['12:00:00', false],
  ])('at %s after a start at 10:30 is %s', (now, coolingDown) => {
    expect(isCoolingDown({ startedAt: at('10:30:00'), interval: '1h', now: at(now) })).toBe(coolingDown);
  });
});
