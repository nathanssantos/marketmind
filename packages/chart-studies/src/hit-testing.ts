import { getDrawingAnchors, type AnchorPoint } from './anchors';
import { HIT_THRESHOLD, HANDLE_HIT_RADIUS, PENCIL_HIT_THRESHOLD, GANN_ANGLES, TEXT_LINE_HEIGHT } from './constants';
import { fibonacciLinesOf } from './fibonacciLines';
import { resolveDrawingIndex } from './resolveIndex';
import { showsPart } from './shapeParts';
import type {
  AreaDrawing,
  CoordinateMapper,
  Drawing,
  DrawingHandle,
  DrawingType,
  FilledShapeDrawing,
  HighlighterDrawing,
  LongPositionDrawing,
  PencilDrawing,
  PriceRangeDrawing,
  RectangleDrawing,
  ShortPositionDrawing,
} from './types';

const TEXT_CHARACTER_WIDTH_RATIO = 0.6;
const FIBONACCI_LEVEL_HIT_MARGIN_LEFT = 20;
const FIBONACCI_LEVEL_HIT_MARGIN_RIGHT = 200;
const POSITION_HIT_MARGIN_LEFT = 20;

interface ScreenPoint {
  x: number;
  y: number;
}

export type LineExtent = 'segment' | 'ray' | 'line';

const EXTENT_LIMITS: Record<LineExtent, readonly [min: number, max: number]> = {
  segment: [0, 1],
  ray: [0, Infinity],
  line: [-Infinity, Infinity],
};

export const pointToLineDistance = (
  px: number, py: number,
  x1: number, y1: number,
  x2: number, y2: number,
  extent: LineExtent = 'segment',
): number => {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return Math.hypot(px - x1, py - y1);
  const [min, max] = EXTENT_LIMITS[extent];
  const along = Math.min(max, Math.max(min, ((px - x1) * dx + (py - y1) * dy) / lengthSquared));
  return Math.hypot(px - (x1 + along * dx), py - (y1 + along * dy));
};

export const pointInRect = (
  px: number, py: number,
  x1: number, y1: number,
  x2: number, y2: number,
): boolean => {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  return px >= minX && px <= maxX && py >= minY && py <= maxY;
};

export const pointNearRectBorder = (
  px: number, py: number,
  x1: number, y1: number,
  x2: number, y2: number,
  threshold: number = HIT_THRESHOLD,
): boolean => {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);

  if (px < minX - threshold || px > maxX + threshold || py < minY - threshold || py > maxY + threshold) return false;

  const nearTop = Math.abs(py - minY) <= threshold && px >= minX - threshold && px <= maxX + threshold;
  const nearBottom = Math.abs(py - maxY) <= threshold && px >= minX - threshold && px <= maxX + threshold;
  const nearLeft = Math.abs(px - minX) <= threshold && py >= minY - threshold && py <= maxY + threshold;
  const nearRight = Math.abs(px - maxX) <= threshold && py >= minY - threshold && py <= maxY + threshold;

  return nearTop || nearBottom || nearLeft || nearRight;
};

export const pointNearPath = (
  px: number, py: number,
  points: Array<{ x: number; y: number }>,
  threshold: number = PENCIL_HIT_THRESHOLD,
): boolean => {
  for (let i = 0; i < points.length - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    if (!p1 || !p2) continue;
    if (pointToLineDistance(px, py, p1.x, p1.y, p2.x, p2.y) <= threshold) return true;
  }
  return false;
};

export const pointNearHandle = (
  px: number, py: number,
  hx: number, hy: number,
  radius: number = HANDLE_HIT_RADIUS,
): boolean => {
  const dx = px - hx;
  const dy = py - hy;
  return dx * dx + dy * dy <= radius * radius;
};

const screenPointAt = (mapper: CoordinateMapper, { index, price, time }: AnchorPoint): ScreenPoint => ({
  x: mapper.indexToCenterX(resolveDrawingIndex(index, time, mapper)),
  y: mapper.priceToY(price),
});

export interface HitTestResult {
  drawingId: string;
  handleType: DrawingHandle['handleType'] | null;
  distance: number;
}

type ShapeHit = Omit<HitTestResult, 'drawingId'>;

const BODY_HIT: ShapeHit = { handleType: 'body', distance: 0 };

const nearestWithin = (distances: number[], threshold: number = HIT_THRESHOLD): ShapeHit | null => {
  const distance = Math.min(...distances);
  return distance <= threshold ? { handleType: null, distance } : null;
};

const lineDistance = ({ x, y }: ScreenPoint, from: ScreenPoint, to: ScreenPoint, extent: LineExtent): number =>
  pointToLineDistance(x, y, from.x, from.y, to.x, to.y, extent);

const rectBorderDistance = ({ x, y }: ScreenPoint, from: ScreenPoint, to: ScreenPoint): number => {
  const corners = [from, { x: to.x, y: from.y }, to, { x: from.x, y: to.y }];
  return Math.min(...corners.map((corner, i) => lineDistance({ x, y }, corner, corners[(i + 1) % corners.length]!, 'segment')));
};

const ellipseHitDistances = (point: ScreenPoint, from: ScreenPoint, to: ScreenPoint): { isInside: boolean; border: number } => {
  const radiusX = Math.abs(to.x - from.x) / 2;
  const radiusY = Math.abs(to.y - from.y) / 2;
  if (radiusX === 0 || radiusY === 0) return { isInside: false, border: Infinity };
  const dx = point.x - (from.x + to.x) / 2;
  const dy = point.y - (from.y + to.y) / 2;
  const reach = Math.hypot(dx / radiusX, dy / radiusY);
  const border = reach === 0 ? Math.min(radiusX, radiusY) : Math.abs(Math.hypot(dx, dy) * (1 - 1 / reach));
  return { isInside: reach <= 1, border };
};

const hitFilledShape = (drawing: FilledShapeDrawing, isInside: boolean, borderDistance: number): ShapeHit | null => {
  const borderHit = showsPart(drawing, 'border') ? nearestWithin([borderDistance]) : null;
  if (borderHit) return borderHit;
  return isInside && showsPart(drawing, 'fill') ? BODY_HIT : null;
};

interface HitContext<D extends Drawing = Drawing> {
  point: ScreenPoint;
  drawing: D;
  anchors: ScreenPoint[];
  mapper: CoordinateMapper;
}

type HitHandlers = { [T in DrawingType]: (context: HitContext<Extract<Drawing, { type: T }>>) => ShapeHit | null };

const hitStraightLine = (extent: LineExtent) => ({ point, anchors: [from, to] }: Pick<HitContext, 'point' | 'anchors'>): ShapeHit | null =>
  from && to ? nearestWithin([lineDistance(point, from, to, extent)]) : null;

const hitFreehand = ({ point, drawing, mapper }: HitContext<PencilDrawing | HighlighterDrawing>): ShapeHit | null => {
  const path = drawing.points.map((anchor) => screenPointAt(mapper, anchor));
  return pointNearPath(point.x, point.y, path) ? { handleType: null, distance: 0 } : null;
};

const hitBox = ({ point, drawing, anchors: [from, to] }: HitContext<RectangleDrawing | AreaDrawing | PriceRangeDrawing>): ShapeHit | null =>
  from && to
    ? hitFilledShape(drawing, pointInRect(point.x, point.y, from.x, from.y, to.x, to.y), rectBorderDistance(point, from, to))
    : null;

const hitPosition = ({ point, anchors: [entry, stop, target] }: HitContext<LongPositionDrawing | ShortPositionDrawing>): ShapeHit | null => {
  if (!entry || !stop || !target || point.x < entry.x - POSITION_HIT_MARGIN_LEFT) return null;
  const levels = [entry.y, stop.y, target.y];
  const lineHit = nearestWithin(levels.map((y) => Math.abs(point.y - y)));
  if (lineHit) return lineHit;
  return point.y >= Math.min(...levels) && point.y <= Math.max(...levels) ? BODY_HIT : null;
};

const HIT_HANDLERS: HitHandlers = {
  line: hitStraightLine('segment'),
  ruler: hitStraightLine('segment'),
  arrow: hitStraightLine('segment'),
  ray: hitStraightLine('ray'),
  trendLine: hitStraightLine('line'),
  pencil: hitFreehand,
  highlighter: hitFreehand,
  rectangle: hitBox,
  area: hitBox,
  priceRange: hitBox,
  longPosition: hitPosition,
  shortPosition: hitPosition,
  horizontalLine: ({ point, anchors: [anchor] }) => (anchor ? nearestWithin([Math.abs(point.y - anchor.y)]) : null),
  verticalLine: ({ point, anchors: [anchor] }) => (anchor ? nearestWithin([Math.abs(point.x - anchor.x)]) : null),
  ellipse: ({ point, drawing, anchors: [from, to] }) => {
    if (!from || !to) return null;
    const { isInside, border } = ellipseHitDistances(point, from, to);
    return hitFilledShape(drawing, isInside, border);
  },
  text: ({ point, drawing, anchors: [anchor] }) => {
    if (!anchor) return null;
    const lines = drawing.text.split('\n');
    const width = Math.max(...lines.map((line) => line.length)) * drawing.fontSize * TEXT_CHARACTER_WIDTH_RATIO;
    const height = lines.length * drawing.fontSize * TEXT_LINE_HEIGHT;
    return pointInRect(point.x, point.y, anchor.x, anchor.y - height, anchor.x + width, anchor.y) ? BODY_HIT : null;
  },
  gannFan: ({ point, anchors: [origin, reach] }) => {
    if (!origin || !reach) return null;
    return nearestWithin(GANN_ANGLES.map(({ slope }) =>
      lineDistance(point, origin, { x: reach.x, y: origin.y + (reach.y - origin.y) * slope }, 'ray')));
  },
  channel: ({ point, drawing, anchors: [from, to, opposite] }) => {
    if (!from || !to || !opposite) return null;
    const oppositeEnd = { x: opposite.x + to.x - from.x, y: opposite.y + to.y - from.y };
    const toFirst = lineDistance(point, from, to, 'line');
    const toOpposite = lineDistance(point, opposite, oppositeEnd, 'line');
    if (showsPart(drawing, 'border')) return nearestWithin([toFirst, toOpposite]);
    return Math.max(toFirst, toOpposite) <= lineDistance(opposite, from, to, 'line') ? BODY_HIT : null;
  },
  pitchfork: ({ point, anchors: [origin, upper, lower] }) => {
    if (!origin || !upper || !lower) return null;
    const direction = { x: (upper.x + lower.x) / 2 - origin.x, y: (upper.y + lower.y) / 2 - origin.y };
    return nearestWithin([origin, upper, lower].map((from) =>
      lineDistance(point, from, { x: from.x + direction.x, y: from.y + direction.y }, 'line')));
  },
  fibonacci: ({ point, drawing, anchors: [low, high], mapper }) => {
    if (!low || !high) return null;
    const swingHit = nearestWithin([lineDistance(point, low, high, 'segment')]);
    if (swingHit) return swingHit;
    const left = Math.min(low.x, high.x) - FIBONACCI_LEVEL_HIT_MARGIN_LEFT;
    const right = Math.max(low.x, high.x) + FIBONACCI_LEVEL_HIT_MARGIN_RIGHT;
    if (point.x < left || point.x > right) return null;
    return nearestWithin(fibonacciLinesOf(drawing).map(({ price }) => Math.abs(point.y - mapper.priceToY(price))));
  },
};

const hitShape = (point: ScreenPoint, drawing: Drawing, mapper: CoordinateMapper): ShapeHit | null => {
  const handler = HIT_HANDLERS[drawing.type] as (context: HitContext) => ShapeHit | null;
  return handler({ point, drawing, mapper, anchors: getDrawingAnchors(drawing).map((anchor) => screenPointAt(mapper, anchor)) });
};

export const hitTestDrawing = (
  px: number, py: number,
  drawing: Drawing,
  mapper: CoordinateMapper,
  isSelected: boolean,
): HitTestResult | null => {
  if (!drawing.visible) return null;

  if (isSelected) {
    const handle = getDrawingAnchors(drawing).find((anchor) => {
      const { x, y } = screenPointAt(mapper, anchor);
      return pointNearHandle(px, py, x, y);
    })?.handle;
    if (handle) return { drawingId: drawing.id, handleType: handle, distance: 0 };
  }

  const hit = hitShape({ x: px, y: py }, drawing, mapper);
  return hit && { drawingId: drawing.id, ...hit };
};

const isBetterHit = (candidate: HitTestResult, best: HitTestResult): boolean => {
  const isCandidateBody = candidate.handleType === 'body';
  const isBestBody = best.handleType === 'body';
  if (isCandidateBody !== isBestBody) return isBestBody;
  return candidate.distance < best.distance;
};

export const hitTestDrawings = (
  px: number, py: number,
  drawings: Drawing[],
  mapper: CoordinateMapper,
  selectedId: string | null,
): HitTestResult | null => {
  const selected = drawings.find(({ id }) => id === selectedId);
  const selectedHit = selected ? hitTestDrawing(px, py, selected, mapper, true) : null;
  if (selectedHit?.handleType && selectedHit.handleType !== 'body') return selectedHit;

  const fromTopToBottom = [...drawings].reverse().sort((a, b) => b.zIndex - a.zIndex);
  let best: HitTestResult | null = null;
  for (const drawing of fromTopToBottom) {
    const hit = hitTestDrawing(px, py, drawing, mapper, false);
    if (hit && (!best || isBetterHit(hit, best))) best = hit;
  }
  return best;
};
