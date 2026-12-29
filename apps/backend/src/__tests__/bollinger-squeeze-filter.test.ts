import type { TimeInterval } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { BOLLINGER_SQUEEZE_FILTER, checkBollingerSqueezeCondition } from '../utils/filters/bollinger-squeeze-filter';
import { candlesOf, randomWalk } from './helpers/candles';

const swinging = (count: number, amplitude: number): number[] =>
  Array.from({ length: count }, (_, index) => 100 + (index % 2 === 0 ? amplitude : -amplitude));
const decide = (closes: number[], threshold?: number, interval: TimeInterval = '5m') =>
  checkBollingerSqueezeCondition(candlesOf(closes, { interval }), threshold);

describe('checkBollingerSqueezeCondition', () => {
  it.each([0.001, 0.01, 1, 10])('blocks a market contracted to a quarter of its usual swing of %d', async (swing) => {
    const result = await decide([...swinging(150, swing), ...swinging(25, swing / 4)]);

    expect(result).toMatchObject({ isAllowed: false, isSqueezing: true });
    expect(result.reason).toContain('contracted');
  });

  it.each([0.001, 0.01, 1, 10])('allows a market that opened to four times its usual swing of %d', async (swing) => {
    expect(await decide([...swinging(150, swing), ...swinging(25, swing * 4)])).toMatchObject({ isAllowed: true, isSqueezing: false });
  });

  it.each([
    ['1m', 0.001],
    ['15m', 0.004],
    ['1d', 0.06],
  ] as const)('blocks a small share of the candles on %s', async (interval, step) => {
    const closes = randomWalk({ count: 420, seed: 11, step });
    const decisions = await Promise.all(Array.from({ length: 100 }, (_, index) => decide(closes.slice(0, 320 + index), undefined, interval)));
    const blocked = decisions.filter(({ isAllowed }) => !isAllowed).length;

    expect(blocked).toBeGreaterThan(0);
    expect(blocked).toBeLessThan(40);
  });

  it('blocks a wider share with a higher threshold and nothing at zero', async () => {
    const closes = randomWalk({ count: 300, seed: 5, step: 0.004 });

    expect((await decide(closes, 1)).isAllowed).toBe(false);
    expect((await decide(closes, 0)).isAllowed).toBe(true);
  });

  it('needs the bands of the whole lookback', async () => {
    const closes = randomWalk({ count: 118, seed: 5, step: 0.004 });

    expect((await decide(closes)).reason).toContain('Insufficient klines (118 < 119)');
    expect((await decide([...closes, 100])).bbWidth).not.toBeNull();
  });

  it('keeps the stored defaults', () => {
    expect(BOLLINGER_SQUEEZE_FILTER).toEqual({ DEFAULT_PERIOD: 20, DEFAULT_STD_DEV: 2, DEFAULT_THRESHOLD: 0.1, WIDTH_LOOKBACK: 100 });
  });
});
