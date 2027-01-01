import { describe, expect, it } from 'vitest';
import { getDrawingAnchors, moveDrawingAnchor, translateDrawing } from '../anchors';
import { deserializeDrawingData, serializeDrawingData } from '../serialization';
import type { Drawing, DrawingType } from '../types';

const T0 = 1_700_000_000_000;
const HOUR = 3_600_000;
const barsFrom = (first: number, count: number): Array<{ openTime: number }> =>
  Array.from({ length: count }, (_, i) => ({ openTime: T0 + (first + i) * HOUR }));
const base = { id: 'd', symbol: 'B', interval: '1h', visible: true, locked: false, zIndex: 0, createdAt: 1, updatedAt: 1 };

const TWO_POINTS = { startIndex: 10, startPrice: 50, startTime: T0 + 10 * HOUR, endIndex: 20, endPrice: 60, endTime: T0 + 20 * HOUR };
const THREE_POINTS = { ...TWO_POINTS, widthIndex: 15, widthPrice: 70, widthTime: T0 + 15 * HOUR };
const ONE_POINT = { index: 10, price: 50, time: T0 + 10 * HOUR };
const POINTS = { points: [{ index: 10.7, price: 50, time: T0 + 10 * HOUR }, { index: 11.2, price: 51, time: T0 + 11 * HOUR }] };
const POSITION = { entryIndex: 10, entryPrice: 50, entryTime: T0 + 10 * HOUR, stopLossPrice: 40, takeProfitPrice: 70 };

const FIELDS: Record<DrawingType, object> = {
  line: TWO_POINTS, ruler: TWO_POINTS, rectangle: TWO_POINTS, area: TWO_POINTS, arrow: TWO_POINTS, ray: TWO_POINTS,
  trendLine: TWO_POINTS, priceRange: TWO_POINTS, ellipse: TWO_POINTS, gannFan: TWO_POINTS,
  channel: THREE_POINTS, pitchfork: THREE_POINTS,
  horizontalLine: ONE_POINT, verticalLine: ONE_POINT,
  text: { ...ONE_POINT, text: 'a\nb', fontSize: 18, fontWeight: 'bold', textDecoration: 'underline' },
  pencil: POINTS, highlighter: POINTS,
  fibonacci: {
    swingLowIndex: 10, swingLowPrice: 50, swingLowTime: T0 + 10 * HOUR,
    swingHighIndex: 20, swingHighPrice: 60, swingHighTime: T0 + 20 * HOUR,
    direction: 'up', levels: [{ level: 0.5, price: 55, label: '50%' }],
  },
  longPosition: POSITION, shortPosition: POSITION,
};
const drawingOf = (type: DrawingType, extra: object = {}): Drawing => ({ ...base, type, ...FIELDS[type], ...extra }) as Drawing;
const TYPES = Object.keys(FIELDS) as DrawingType[];

describe.each(TYPES)('%s', (type) => {
  it('is the same drawing after saving and loading', () => {
    const drawing = drawingOf(type, { color: '#ff0000', lineWidth: 3 });
    expect(deserializeDrawingData(type, serializeDrawingData(drawing), base, barsFrom(0, 100))).toEqual(drawing);
  });

  it('moves with its bars when older ones are loaded before opening it', () => {
    const loaded = deserializeDrawingData(type, serializeDrawingData(drawingOf(type)), base, barsFrom(-30, 130))!;
    const shift = getDrawingAnchors(loaded).map(({ index }, i) => index - getDrawingAnchors(drawingOf(type))[i]!.index);
    for (const bars of shift) expect(bars).toBeCloseTo(30);
  });

  it('moves every point by the same distance', () => {
    const original = getDrawingAnchors(drawingOf(type));
    const moved = getDrawingAnchors(translateDrawing(drawingOf(type), { index: 5, price: 2 }, barsFrom(0, 100)));
    moved.forEach((anchor, i) => {
      expect(anchor.index - original[i]!.index).toBeCloseTo(5);
      expect(anchor.price - original[i]!.price).toBeCloseTo(2);
      expect(anchor.time! - original[i]!.time!).toBe(5 * HOUR);
    });
  });
});

describe('moveDrawingAnchor', () => {
  it('moves only the point that was grabbed', () => {
    const moved = moveDrawingAnchor(drawingOf('pitchfork'), 'start', { index: 5, price: 1, time: T0 });
    expect(moved).toMatchObject({ ...THREE_POINTS, startIndex: 5, startPrice: 1, startTime: T0 });
  });

  it('changes only the price of the stop and the target of a position', () => {
    const point = { index: 99, price: 45, time: T0 };
    expect(moveDrawingAnchor(drawingOf('longPosition'), 'end', point)).toEqual(drawingOf('longPosition', { stopLossPrice: 45 }));
    expect(moveDrawingAnchor(drawingOf('longPosition'), 'width', point)).toEqual(drawingOf('longPosition', { takeProfitPrice: 45 }));
  });
});

describe('drawings saved in the earlier format', () => {
  it('opens a pencil saved with the time of the nearest bar at the same place', () => {
    const data = JSON.stringify({ points: [{ index: 10.7, price: 50, time: T0 + 11 * HOUR }, { index: 11.2, price: 51, time: T0 + 11 * HOUR }] });
    const opened = getDrawingAnchors(deserializeDrawingData('pencil', data, base, barsFrom(-30, 130))!);
    expect(opened[0]!.index).toBeCloseTo(40.7);
    expect(opened[1]!.index).toBeCloseTo(41.2);
  });

  it('places a point saved without time by its distance to the timed one', () => {
    const { endTime: _, ...data } = { ...TWO_POINTS, endIndex: 105 };
    const opened = deserializeDrawingData('rectangle', JSON.stringify(data), base, barsFrom(-30, 130));
    expect(opened).toMatchObject({ startIndex: 40, endIndex: 135, endTime: T0 + 105 * HOUR });
  });

  it('keeps the bar of a drawing saved without any time', () => {
    const { startTime: _start, endTime: _end, ...data } = TWO_POINTS;
    expect(deserializeDrawingData('line', JSON.stringify(data), base, barsFrom(0, 100))).toMatchObject(TWO_POINTS);
  });

  it('refuses data without coordinates', () => {
    expect(deserializeDrawingData('line', '{"startIndex":1}', base)).toBeNull();
    expect(deserializeDrawingData('unknown' as DrawingType, '{}', base)).toBeNull();
  });
});
