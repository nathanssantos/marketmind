import type { LiquidityHeatmapBucket } from '@marketmind/types';
import { describe, expect, it } from 'vitest';
import { heatmapLevelsBetween } from './heatmapLevels';

const MINUTE_MS = 60_000;
const bucket = (minute: number, bids: Record<string, number>, asks: Record<string, number> = {}): LiquidityHeatmapBucket => ({ time: minute * MINUTE_MS, bids, asks });
const levelsOf = (buckets: LiquidityHeatmapBucket[], fromMinute: number, toMinute: number, searchStart = 0) => {
  const { bids, asks, nextSearchStart } = heatmapLevelsBetween(buckets, fromMinute * MINUTE_MS, toMinute * MINUTE_MS - 1, searchStart);
  return { bids: Object.fromEntries(bids), asks: Object.fromEntries(asks), nextSearchStart };
};

describe('heatmap levels of a candle', () => {
  it('keeps the largest quantity of each price among the minutes of the candle', () => {
    const buckets = [bucket(0, { 100: 9 }), bucket(1, { 100: 2, 110: 5 }, { 120: 1 }), bucket(2, { 100: 4 }, { 120: 3 }), bucket(3, { 100: 8 })];

    expect(levelsOf(buckets, 1, 3)).toEqual({ bids: { 100: 4, 110: 5 }, asks: { 120: 3 }, nextSearchStart: 2 });
  });

  it('continues from the last minute of the previous candle', () => {
    const buckets = [0, 1, 2, 3].map((minute) => bucket(minute, { 100: minute + 1 }));
    const { nextSearchStart } = levelsOf(buckets, 0, 2);

    expect(levelsOf(buckets, 2, 4, nextSearchStart).bids).toEqual({ 100: 4 });
  });

  it('is empty for a candle without data', () => {
    expect(levelsOf([bucket(5, { 100: 1 })], 1, 3)).toEqual({ bids: {}, asks: {}, nextSearchStart: 0 });
  });

  it('returns the same result while nothing changes', () => {
    const buckets = [bucket(1, { 100: 2 }), bucket(2, { 100: 4 })];

    expect(heatmapLevelsBetween(buckets, MINUTE_MS, 3 * MINUTE_MS, 0).bids).toBe(heatmapLevelsBetween(buckets, MINUTE_MS, 3 * MINUTE_MS, 0).bids);
  });

  it('follows the open minute when it is replaced, up and down', () => {
    const buckets = [bucket(1, { 100: 2 }), bucket(2, { 100: 4, 110: 1 })];
    expect(levelsOf(buckets, 1, 3).bids).toEqual({ 100: 4, 110: 1 });

    buckets[1] = bucket(2, { 100: 7 });
    expect(levelsOf(buckets, 1, 3).bids).toEqual({ 100: 7 });

    buckets[1] = bucket(2, { 100: 1 });
    expect(levelsOf(buckets, 1, 3).bids).toEqual({ 100: 2 });
  });

  it('takes a new minute in and lets the oldest one go', () => {
    const buckets = [bucket(1, { 100: 9 }), bucket(2, { 100: 4 })];
    levelsOf(buckets, 0, 5);

    buckets.push(bucket(3, { 100: 5 }));
    expect(levelsOf(buckets, 0, 5).bids).toEqual({ 100: 9 });

    buckets.splice(0, 1);
    expect(levelsOf(buckets, 0, 5).bids).toEqual({ 100: 5 });
  });

  it('keeps charts with different timeframes apart when they share the data', () => {
    const buckets = [bucket(0, { 100: 1 }), bucket(1, { 100: 9 })];

    expect(levelsOf(buckets, 0, 1).bids).toEqual({ 100: 1 });
    expect(levelsOf(buckets, 0, 2).bids).toEqual({ 100: 9 });
  });
});
