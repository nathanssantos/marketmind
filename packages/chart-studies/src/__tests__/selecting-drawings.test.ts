import { describe, expect, it } from 'vitest';
import { hitTestDrawings } from '../hit-testing';
import type { CoordinateMapper, Drawing } from '../types';

const mapper: CoordinateMapper = {
  priceToY: (price) => (100 - price) * 10,
  yToPrice: (y) => 100 - y / 10,
  indexToX: (index) => index * 10,
  xToIndex: (x) => x / 10,
  indexToCenterX: (index) => index * 10,
  timeToIndex: () => -1,
  getKlineTime: () => undefined,
};
const base = { symbol: 'B', interval: '1h', visible: true, locked: false, zIndex: 0, createdAt: 1, updatedAt: 1 };
const make = (id: string, type: Drawing['type'], extra: object = {}): Drawing =>
  ({ ...base, id, type, startIndex: 10, startPrice: 90, endIndex: 50, endPrice: 50, ...extra }) as Drawing;
const hitAt = (x: number, y: number, drawings: Drawing[], selected: string | null = null): string | null =>
  hitTestDrawings(x, y, drawings, mapper, selected)?.drawingId ?? null;

const BIG = { startIndex: 0, startPrice: 90, endIndex: 60, endPrice: 30 };

describe('choosing a drawing among several', () => {
  it('chooses a line drawn inside a rectangle', () => {
    expect(hitAt(302, 300, [make('line', 'line'), make('box', 'rectangle', BIG)])).toBe('line');
  });

  it('chooses the inner line even when the rectangle is the selected one', () => {
    expect(hitAt(302, 300, [make('line', 'line'), make('box', 'rectangle', BIG)], 'box')).toBe('line');
  });

  it('chooses the rectangle on top when two overlap', () => {
    expect(hitAt(300, 300, [make('below', 'rectangle', BIG), make('above', 'rectangle', BIG)])).toBe('above');
    expect(hitAt(300, 300, [make('raised', 'rectangle', { ...BIG, zIndex: 1 }), make('later', 'rectangle', BIG)])).toBe('raised');
  });
});

describe('shapes with a border and a background', () => {
  it.each(['rectangle', 'area', 'priceRange', 'ellipse'] as const)('%s without background is clickable only on its border', (type) => {
    const onlyBorder = [make('a', type, { onlyPart: 'border' })];
    expect(hitAt(300, 300, onlyBorder)).toBeNull();
    expect(hitAt(102, 300, onlyBorder)).toBe('a');
    expect(hitAt(300, 300, [make('a', type)])).toBe('a');
    expect(hitAt(300, 300, [make('a', type, { onlyPart: 'fill' })])).toBe('a');
  });

  it('ignores the empty corner of an ellipse', () => {
    expect(hitAt(106, 106, [make('a', 'ellipse')])).toBeNull();
  });

  it('selects a channel by its background when it has no border', () => {
    const channel = { startIndex: 10, startPrice: 50, endIndex: 20, endPrice: 50, widthIndex: 10, widthPrice: 30 };
    expect(hitAt(800, 600, [make('a', 'channel', { ...channel, onlyPart: 'fill' })])).toBe('a');
    expect(hitAt(800, 600, [make('a', 'channel', channel)])).toBeNull();
    expect(hitAt(800, 800, [make('a', 'channel', { ...channel, onlyPart: 'fill' })])).toBeNull();
  });
});

describe('lines that go to the edge of the chart', () => {
  it('selects a ray beyond its second point but not behind the first', () => {
    expect(hitAt(700, 700, [make('a', 'ray')])).toBe('a');
    expect(hitAt(50, 50, [make('a', 'ray')])).toBeNull();
  });

  it('selects both sides of a channel along their whole length', () => {
    const channel = make('a', 'channel', { startIndex: 40, startPrice: 50, endIndex: 50, endPrice: 50, widthIndex: 40, widthPrice: 30 });
    expect([hitAt(5, 500, [channel]), hitAt(900, 700, [channel])]).toEqual(['a', 'a']);
  });

  it('selects the three lines of a pitchfork', () => {
    const pitchfork = make('a', 'pitchfork', { startIndex: 10, startPrice: 50, endIndex: 20, endPrice: 60, widthIndex: 20, widthPrice: 40 });
    expect([hitAt(700, 500, [pitchfork]), hitAt(700, 400, [pitchfork]), hitAt(700, 600, [pitchfork])]).toEqual(['a', 'a', 'a']);
  });
});

describe('fibonacci lines', () => {
  const fibonacci = make('a', 'fibonacci', {
    swingLowIndex: 10, swingLowPrice: 0, swingHighIndex: 20, swingHighPrice: 100, direction: 'up',
    levels: [{ level: 0.5, price: 50, label: '' }, { level: 0.886, price: 88.6, label: '' }],
  });

  it('selects the unlabelled line of the golden zone', () => {
    expect(hitAt(300, 650, [fibonacci])).toBe('a');
  });

  it('ignores a level that is not drawn', () => {
    expect(hitAt(300, 114, [fibonacci])).toBeNull();
  });
});
