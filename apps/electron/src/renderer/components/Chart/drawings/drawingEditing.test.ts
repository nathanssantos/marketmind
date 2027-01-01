import type { Drawing, DrawingType, LineDrawing } from '@marketmind/chart-studies';
import { resolveDrawingIndices } from '@marketmind/chart-studies';
import type { Kline } from '@marketmind/types';
import { useDrawingStore } from '@renderer/store/drawingStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useDrawingInteraction } from './useDrawingInteraction';

const T0 = 1_700_000_000_000;
const HOUR = 3_600_000;
const BAR_WIDTH = 10;
const PRICE_SCALE = 10;

const barsFrom = (first: number, count: number): Kline[] =>
  Array.from({ length: count }, (_, i) => ({ openTime: T0 + (first + i) * HOUR, open: '5000', high: '5000', low: '5000', close: '5000' }) as Kline);

const centerOf = (bar: number): number => bar * BAR_WIDTH + BAR_WIDTH / 2;
const yOf = (price: number): number => (100 - price) * PRICE_SCALE;

const managerFor = (klines: Kline[]): CanvasManager => ({
  markDirty: () => undefined,
  indexToX: (index: number) => index * BAR_WIDTH,
  indexToCenterX: centerOf,
  priceToY: yOf,
  yToPrice: (y: number) => 100 - y / PRICE_SCALE,
  getViewport: () => ({ start: 0, end: 100 }),
  getDimensions: () => ({ chartWidth: 1000, chartHeight: 1000 }),
  timeToIndex: (time: number) => klines.findIndex(({ openTime }) => openTime === time),
  getKlineTime: (index: number) => klines[index]?.openTime,
}) as unknown as CanvasManager;

const chartWith = (klines: Kline[]) =>
  renderHook((props: { klines: Kline[] }) => useDrawingInteraction({ manager: managerFor(props.klines), klines: props.klines, symbol: 'B', interval: '1h' }), { initialProps: { klines } });

type Chart = ReturnType<typeof chartWith>;
type Point = readonly [x: number, y: number];

const press = ({ result }: Chart, [x, y]: Point): void => act(() => { result.current.handleMouseDown(x, y); });
const move = ({ result }: Chart, [x, y]: Point): void => act(() => { result.current.handleMouseMove(x, y); });
const release = ({ result }: Chart, [x, y]: Point): void => act(() => { result.current.handleMouseUp(x, y); });
const drag = (chart: Chart, from: Point, to: Point): void => { press(chart, from); move(chart, to); release(chart, to); };

const store = () => useDrawingStore.getState();
const drawings = (): Drawing[] => store().getDrawingsForSymbol('B', '1h');
const lineOf = (drawing: Drawing | undefined): LineDrawing => drawing as LineDrawing;

const line = (extra: object = {}): Drawing => ({
  id: 'a', type: 'line', symbol: 'B', interval: '1h', createdAt: 1, updatedAt: 1, visible: true, locked: false, zIndex: 0,
  startIndex: 10, startPrice: 50, startTime: T0 + 10 * HOUR, endIndex: 20, endPrice: 60, endTime: T0 + 20 * HOUR, ...extra,
}) as Drawing;
const select = (drawing: Drawing): void => {
  store().setDrawingsForSymbol('B', '1h', [drawing]);
  store().selectDrawing(drawing.id);
};
const LINE_MIDDLE: Point = [centerOf(15), yOf(55)];

beforeEach(() => {
  store().clearHistory();
  store().clearAll();
  useDrawingStore.setState({ magnetEnabled: false });
});

describe('undo', () => {
  it('removes the first colour given to a drawing', () => {
    select(line());
    store().updateDrawing('a', { color: '#ff0000' });
    store().undo('B', '1h');
    expect(drawings()[0]).not.toHaveProperty('color');
    store().redo('B', '1h');
    expect(drawings()[0]?.color).toBe('#ff0000');
  });

  it('brings back the part removed from a shape', () => {
    select(line({ type: 'rectangle' }));
    store().updateDrawing('a', { onlyPart: 'fill' });
    store().undo('B', '1h');
    expect(drawings()[0]).not.toHaveProperty('onlyPart');
  });

  it('reverts a whole drag in one step', () => {
    const chart = chartWith(barsFrom(0, 100));
    select(line());
    press(chart, LINE_MIDDLE);
    for (let i = 1; i <= 7; i++) move(chart, [LINE_MIDDLE[0] + i * BAR_WIDTH, LINE_MIDDLE[1]]);
    release(chart, [LINE_MIDDLE[0] + 7 * BAR_WIDTH, LINE_MIDDLE[1]]);
    expect(lineOf(drawings()[0]).startIndex).toBe(17);

    store().undo('B', '1h');
    expect(lineOf(drawings()[0]).startIndex).toBe(10);
    expect(store().canUndo('B', '1h')).toBe(false);
    store().redo('B', '1h');
    expect(lineOf(drawings()[0]).startIndex).toBe(17);
  });

  it('keeps two drags as two steps', () => {
    const chart = chartWith(barsFrom(0, 100));
    select(line());
    drag(chart, LINE_MIDDLE, [LINE_MIDDLE[0] + 30, LINE_MIDDLE[1]]);
    drag(chart, [LINE_MIDDLE[0] + 30, LINE_MIDDLE[1]], [LINE_MIDDLE[0] + 50, LINE_MIDDLE[1]]);
    store().undo('B', '1h');
    expect(lineOf(drawings()[0]).startIndex).toBe(13);
  });

  it('has nothing to revert after a drag cancelled with Escape', () => {
    const chart = chartWith(barsFrom(0, 100));
    select(line());
    press(chart, LINE_MIDDLE);
    move(chart, [LINE_MIDDLE[0] + 50, LINE_MIDDLE[1]]);
    act(() => { chart.result.current.cancelInteraction({ revert: true }); });
    expect(lineOf(drawings()[0]).startIndex).toBe(10);
    expect(store().canUndo('B', '1h')).toBe(false);
  });

  it('removes a pasted drawing', () => {
    select(line());
    store().duplicateDrawing(line());
    store().undo('B', '1h');
    expect(drawings().map(({ id }) => id)).toEqual(['a']);
  });
});

describe('after older bars are loaded', () => {
  const klines = barsFrom(-30, 130);
  const middle: Point = [centerOf(45), yOf(55)];

  it('drags by the distance of the mouse only', () => {
    select(line());
    drag(chartWith(klines), middle, [middle[0] + BAR_WIDTH, middle[1]]);
    expect(lineOf(drawings()[0])).toMatchObject({ startTime: T0 + 11 * HOUR, endTime: T0 + 21 * HOUR });
  });

  it('keeps following the mouse when they arrive in the middle of a drag', () => {
    const chart = chartWith(barsFrom(0, 100));
    select(line());
    press(chart, LINE_MIDDLE);
    chart.rerender({ klines });
    move(chart, [centerOf(46), yOf(55)]);
    expect(lineOf(drawings()[0]).startTime).toBe(T0 + 11 * HOUR);
  });

  it('pastes beside the original', () => {
    select(line());
    const pasted = store().duplicateDrawing(line(), { offsetIndex: 3, klines });
    expect(lineOf(resolveDrawingIndices(pasted, klines)).startIndex).toBe(43);
  });

  it('keeps a corner placed beyond the last bar', () => {
    store().setActiveTool('rectangle');
    drag(chartWith(barsFrom(0, 80)), [centerOf(70), 300], [centerOf(90), 500]);
    const resolved = lineOf(resolveDrawingIndices(drawings()[0]!, barsFrom(-30, 110)));
    expect([resolved.startIndex, resolved.endIndex]).toEqual([100, 120]);
  });
});

describe('placing points', () => {
  it.each<DrawingType>(['line', 'fibonacci', 'rectangle'])('puts both points of a %s on the bars under the mouse', (type) => {
    store().setActiveTool(type);
    drag(chartWith(barsFrom(0, 100)), [centerOf(20) + 4, 300], [centerOf(40) - 4, 500]);
    expect(drawings()[0]).toMatchObject(type === 'fibonacci'
      ? { swingLowIndex: 20, swingLowTime: T0 + 20 * HOUR, swingHighIndex: 40, swingHighTime: T0 + 40 * HOUR }
      : { startIndex: 20, startTime: T0 + 20 * HOUR, endIndex: 40, endTime: T0 + 40 * HOUR });
  });

  it('draws the pencil exactly under the mouse', () => {
    store().setActiveTool('pencil');
    drag(chartWith(barsFrom(0, 100)), [203, 300], [417, 500]);
    const { points } = drawings()[0] as Drawing & { type: 'pencil' };
    expect(points.map(({ index }) => centerOf(index))).toEqual([expect.closeTo(203), expect.closeTo(417)]);
  });

  it.each<DrawingType>(['pencil', 'ellipse', 'line', 'pitchfork'])('discards a %s made by a click without moving', (type) => {
    store().setActiveTool(type);
    const chart = chartWith(barsFrom(0, 100));
    press(chart, [200, 300]);
    release(chart, [200, 300]);
    expect(drawings()).toHaveLength(0);
    expect(chart.result.current.isDrawing()).toBe(false);
  });

  it('needs three points for a pitchfork', () => {
    store().setActiveTool('pitchfork');
    const chart = chartWith(barsFrom(0, 100));
    drag(chart, [centerOf(10), 500], [centerOf(20), 400]);
    expect(drawings()).toHaveLength(0);
    press(chart, [centerOf(25), 600]);
    expect(drawings()[0]).toMatchObject({ startIndex: 10, endIndex: 20, widthIndex: 25 });
    expect(store().selectedDrawingId).toBe(drawings()[0]!.id);
  });

  it('mirrors the target of a position when the stop is placed', () => {
    store().setActiveTool('shortPosition');
    drag(chartWith(barsFrom(0, 100)), [centerOf(10), yOf(50)], [centerOf(12), yOf(60)]);
    expect(drawings()[0]).toMatchObject({ entryPrice: 50, stopLossPrice: 60, takeProfitPrice: 40 });
  });
});

describe('grabbing a selected drawing', () => {
  it.each<DrawingType>(['pitchfork', 'channel'])('moves the first point of a %s', (type) => {
    select(line({ type, widthIndex: 20, widthPrice: 30, widthTime: T0 + 20 * HOUR }));
    drag(chartWith(barsFrom(0, 100)), [centerOf(10), yOf(50)], [centerOf(5), yOf(50)]);
    expect(drawings()[0]).toMatchObject({ startIndex: 5, endIndex: 20, widthIndex: 20 });
  });

  it('moves a whole pencil stroke by its end', () => {
    select({ ...line(), type: 'pencil', points: [{ index: 10, price: 50, time: T0 + 10 * HOUR }, { index: 20, price: 60, time: T0 + 20 * HOUR }] } as Drawing);
    drag(chartWith(barsFrom(0, 100)), [centerOf(20), yOf(60)], [centerOf(23), yOf(60)]);
    expect((drawings()[0] as Drawing & { type: 'pencil' }).points.map(({ index }) => index)).toEqual([13, 23]);
  });

  it('recalculates the levels of a fibonacci', () => {
    select({
      ...line(), type: 'fibonacci', direction: 'up', levels: [],
      swingLowIndex: 10, swingLowPrice: 50, swingLowTime: T0 + 10 * HOUR, swingHighIndex: 20, swingHighPrice: 60, swingHighTime: T0 + 20 * HOUR,
    } as Drawing);
    drag(chartWith(barsFrom(0, 100)), [centerOf(20), yOf(60)], [centerOf(20), yOf(30)]);
    const fibonacci = drawings()[0] as Drawing & { type: 'fibonacci' };
    expect(fibonacci.direction).toBe('down');
    expect(fibonacci.levels.find(({ level }) => level === 0.5)?.price).toBeCloseTo(40);
  });

  it('does not move a locked drawing', () => {
    select(line({ locked: true }));
    drag(chartWith(barsFrom(0, 100)), LINE_MIDDLE, [LINE_MIDDLE[0] + 50, LINE_MIDDLE[1]]);
    expect(lineOf(drawings()[0]).startIndex).toBe(10);
  });
});
