import type { Drawing } from '@marketmind/chart-studies';
import { describe, expect, it } from 'vitest';
import { isDrawingInViewport } from './isDrawingInViewport';

const VIEW = { start: 100, end: 200 };
const between = (type: Drawing['type'], startIndex: number, endIndex: number): Drawing =>
  ({ type, startIndex, startPrice: 1, endIndex, endPrice: 2, widthIndex: endIndex, widthPrice: 3 }) as Drawing;

describe('isDrawingInViewport', () => {
  it.each(['ray', 'channel', 'pitchfork', 'trendLine', 'gannFan'] as const)('keeps a %s whose points are all to the right of the screen', (type) => {
    expect(isDrawingInViewport(between(type, 260, 250), VIEW)).toBe(true);
  });

  it('skips a rectangle outside the screen on either side', () => {
    expect(isDrawingInViewport(between('rectangle', 10, 50), VIEW)).toBe(false);
    expect(isDrawingInViewport(between('rectangle', 250, 260), VIEW)).toBe(false);
    expect(isDrawingInViewport(between('rectangle', 50, 260), VIEW)).toBe(true);
  });

  it('keeps a text that starts before the screen', () => {
    expect(isDrawingInViewport({ type: 'text', index: 98, price: 1 } as Drawing, VIEW)).toBe(true);
  });

  it('uses every point of a pencil stroke', () => {
    const points = [{ index: 10, price: 1 }, { index: 150, price: 1 }, { index: 20, price: 1 }];
    expect(isDrawingInViewport({ type: 'pencil', points } as Drawing, VIEW)).toBe(true);
    expect(isDrawingInViewport({ type: 'pencil', points: [] } as unknown as Drawing, VIEW)).toBe(false);
  });
});
