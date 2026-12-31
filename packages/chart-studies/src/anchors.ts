import type { Drawing, DrawingHandle, DrawingType, HighlighterDrawing, PencilDrawing } from './types';
import { klineIndexAt, klineTimeAt, type KlineWithTime } from './klineTimeline';

export type AnchorHandle = Exclude<DrawingHandle['handleType'], 'body'>;

export interface AnchorPoint {
  index: number;
  price: number;
  time?: number;
}

export interface DrawingAnchor extends AnchorPoint {
  handle: AnchorHandle;
}

interface AnchorFields {
  handle: AnchorHandle;
  index: string;
  price: string;
  time: string;
}

type FreehandDrawing = PencilDrawing | HighlighterDrawing;

const START: AnchorFields = { handle: 'start', index: 'startIndex', price: 'startPrice', time: 'startTime' };
const END: AnchorFields = { handle: 'end', index: 'endIndex', price: 'endPrice', time: 'endTime' };
const WIDTH: AnchorFields = { handle: 'width', index: 'widthIndex', price: 'widthPrice', time: 'widthTime' };

const TWO_POINTS = [START, END] as const;
const THREE_POINTS = [START, END, WIDTH] as const;
const SINGLE_POINT = [{ handle: 'start', index: 'index', price: 'price', time: 'time' }] as const;
const SWING = [
  { handle: 'swingLow', index: 'swingLowIndex', price: 'swingLowPrice', time: 'swingLowTime' },
  { handle: 'swingHigh', index: 'swingHighIndex', price: 'swingHighPrice', time: 'swingHighTime' },
] as const;
const POSITION = [
  { handle: 'start', index: 'entryIndex', price: 'entryPrice', time: 'entryTime' },
  { handle: 'end', index: 'entryIndex', price: 'stopLossPrice', time: 'entryTime' },
  { handle: 'width', index: 'entryIndex', price: 'takeProfitPrice', time: 'entryTime' },
] as const;

const ANCHOR_FIELDS: Record<Exclude<DrawingType, FreehandDrawing['type']>, readonly AnchorFields[]> = {
  line: TWO_POINTS,
  ruler: TWO_POINTS,
  rectangle: TWO_POINTS,
  area: TWO_POINTS,
  arrow: TWO_POINTS,
  ray: TWO_POINTS,
  trendLine: TWO_POINTS,
  priceRange: TWO_POINTS,
  ellipse: TWO_POINTS,
  gannFan: TWO_POINTS,
  channel: THREE_POINTS,
  pitchfork: THREE_POINTS,
  text: SINGLE_POINT,
  horizontalLine: SINGLE_POINT,
  verticalLine: SINGLE_POINT,
  fibonacci: SWING,
  longPosition: POSITION,
  shortPosition: POSITION,
};

export const isDrawingType = (type: string): type is DrawingType =>
  type === 'pencil' || type === 'highlighter' || type in ANCHOR_FIELDS;

const isFreehand = (drawing: Drawing): drawing is FreehandDrawing => drawing.type === 'pencil' || drawing.type === 'highlighter';

const readAnchor = (drawing: Drawing, { handle, index, price, time }: AnchorFields): DrawingAnchor => {
  const fields = drawing as unknown as Record<string, number | undefined>;
  return { handle, index: fields[index] ?? NaN, price: fields[price] ?? NaN, time: fields[time] };
};

const writeAnchor = (fields: AnchorFields, { index, price, time }: AnchorPoint): Record<string, number | undefined> => ({
  [fields.index]: index,
  [fields.price]: price,
  [fields.time]: time,
});

export const getDrawingAnchors = (drawing: Drawing): DrawingAnchor[] => {
  if (!isFreehand(drawing)) return ANCHOR_FIELDS[drawing.type].map((fields) => readAnchor(drawing, fields));
  const first = drawing.points[0];
  const last = drawing.points[drawing.points.length - 1];
  if (!first || !last) return [];
  return [{ handle: 'start', ...first }, { handle: 'end', ...last }];
};

export const mapDrawingAnchors = (drawing: Drawing, change: (anchor: AnchorPoint) => AnchorPoint): Drawing => {
  if (isFreehand(drawing)) return { ...drawing, points: drawing.points.map(change) };
  return ANCHOR_FIELDS[drawing.type].reduce<Drawing>(
    (changed, fields) => ({ ...changed, ...writeAnchor(fields, change(readAnchor(drawing, fields))) }) as Drawing,
    drawing,
  );
};

export const moveDrawingAnchor = (drawing: Drawing, handle: AnchorHandle, point: AnchorPoint): Drawing => {
  if (isFreehand(drawing)) return drawing;
  const fields = ANCHOR_FIELDS[drawing.type].find((candidate) => candidate.handle === handle);
  if (!fields) return drawing;
  const isPriceOnly = fields.index === 'entryIndex' && handle !== 'start';
  return { ...drawing, ...(isPriceOnly ? { [fields.price]: point.price } : writeAnchor(fields, point)) } as Drawing;
};

export const translateDrawing = (
  drawing: Drawing,
  { index: deltaIndex, price: deltaPrice }: Pick<AnchorPoint, 'index' | 'price'>,
  klines: readonly KlineWithTime[],
): Drawing => {
  const moved = mapDrawingAnchors(drawing, (anchor) => {
    const index = anchor.index + deltaIndex;
    return { index, price: anchor.price + deltaPrice, time: klineTimeAt(klines, index) };
  });
  if (moved.type !== 'fibonacci') return moved;
  return { ...moved, levels: moved.levels.map((level) => ({ ...level, price: level.price + deltaPrice })) };
};

export const fractionOf = (index: number): number => index - Math.floor(index);

export const resolveAnchor = (anchor: AnchorPoint, klines: readonly KlineWithTime[]): AnchorPoint => {
  if (anchor.time === undefined) return anchor;
  const bar = klineIndexAt(klines, anchor.time);
  return bar === undefined ? anchor : { ...anchor, index: bar + fractionOf(anchor.index) };
};

export const resolveDrawingIndices = (drawing: Drawing, klines: readonly KlineWithTime[]): Drawing =>
  klines.length === 0 ? drawing : mapDrawingAnchors(drawing, (anchor) => resolveAnchor(anchor, klines));

export type DrawingResolver = (drawing: Drawing, klines: readonly KlineWithTime[]) => Drawing;

export const createDrawingResolver = (): DrawingResolver => {
  let resolved = new WeakMap<Drawing, Drawing>();
  let windowKey = '';
  return (drawing, klines) => {
    const key = `${klines.length}:${klines[0]?.openTime}:${klines[klines.length - 1]?.openTime}`;
    if (key !== windowKey) {
      resolved = new WeakMap();
      windowKey = key;
    }
    const known = resolved.get(drawing);
    if (known) return known;
    const result = resolveDrawingIndices(drawing, klines);
    resolved.set(drawing, result);
    return result;
  };
};
