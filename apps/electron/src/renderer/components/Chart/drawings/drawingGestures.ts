import type { AnchorHandle, AnchorPoint, Drawing, DrawingType, FibonacciDrawing, KlineWithTime } from '@marketmind/chart-studies';
import {
  DEFAULT_FONT_SIZE,
  fibonacciLegOf,
  fibonacciPriceAt,
  getDrawingAnchors,
  isFilledShape,
  moveDrawingAnchor,
  translateDrawing,
} from '@marketmind/chart-studies';
import { FIBONACCI_ALL_LEVELS, formatFibonacciLabel } from '@marketmind/fibonacci';
import { INDICATOR_COLORS } from '@shared/constants';

let nextDrawingId = 1;
const generateId = (): string => `drawing-${Date.now()}-${nextDrawingId++}`;

const FREEHAND_TYPES: ReadonlySet<DrawingType> = new Set<DrawingType>(['pencil', 'highlighter']);
const SINGLE_CLICK_TYPES: ReadonlySet<DrawingType> = new Set<DrawingType>(['text', 'horizontalLine', 'verticalLine']);
const THREE_POINT_TYPES: ReadonlySet<DrawingType> = new Set<DrawingType>(['channel', 'pitchfork']);

export const isFreehandType = (type: DrawingType): boolean => FREEHAND_TYPES.has(type);
export const isSingleClickType = (type: DrawingType): boolean => SINGLE_CLICK_TYPES.has(type);
export const isThreePointType = (type: DrawingType): boolean => THREE_POINT_TYPES.has(type);

const withFibonacciLevels = (drawing: FibonacciDrawing): FibonacciDrawing => {
  const direction = drawing.swingHighPrice >= drawing.swingLowPrice ? 'up' : 'down';
  const leg = fibonacciLegOf({ ...drawing, direction });
  if (leg.highPrice <= leg.lowPrice) return { ...drawing, direction, levels: [] };
  return {
    ...drawing,
    direction,
    levels: FIBONACCI_ALL_LEVELS.map((level) => ({
      level,
      price: fibonacciPriceAt(leg, level),
      label: formatFibonacciLabel(level),
    })),
  };
};

const placeAnchor = (drawing: Drawing, handle: AnchorHandle, point: AnchorPoint): Drawing => {
  const placed = moveDrawingAnchor(drawing, handle, point);
  return placed.type === 'fibonacci' ? withFibonacciLevels(placed) : placed;
};

interface DrawingStart {
  type: DrawingType;
  symbol: string;
  interval: string;
  point: AnchorPoint;
}

export const startDrawing = ({ type, symbol, interval, point }: DrawingStart): Drawing => {
  const { index, price, time } = point;
  const now = Date.now();
  const base = { id: generateId(), symbol, interval, visible: true, locked: false, zIndex: 0, createdAt: now, updatedAt: now };
  const start = { startIndex: index, startPrice: price, startTime: time, endIndex: index, endPrice: price, endTime: time };

  if (type === 'pencil' || type === 'highlighter') return { ...base, type, points: [point] };
  if (type === 'horizontalLine' || type === 'verticalLine') return { ...base, type, ...point };
  if (type === 'channel' || type === 'pitchfork') {
    return { ...base, type, ...start, widthIndex: index, widthPrice: price, widthTime: time };
  }
  if (type === 'longPosition' || type === 'shortPosition') {
    return { ...base, type, entryIndex: index, entryPrice: price, entryTime: time, stopLossPrice: price, takeProfitPrice: price };
  }
  if (type === 'fibonacci') {
    return {
      ...base, type, direction: 'up', levels: [],
      swingLowIndex: index, swingLowPrice: price, swingLowTime: time,
      swingHighIndex: index, swingHighPrice: price, swingHighTime: time,
    };
  }
  if (type === 'text') {
    return {
      ...base, type, ...point,
      text: '', fontSize: DEFAULT_FONT_SIZE, fontWeight: 'normal', textDecoration: 'none', color: INDICATOR_COLORS.LABEL_TEXT,
    };
  }
  return { ...base, type, ...start };
};

export const extendDrawing = (drawing: Drawing, point: AnchorPoint): Drawing => {
  if (drawing.type === 'pencil' || drawing.type === 'highlighter') return { ...drawing, points: [...drawing.points, point] };
  if (drawing.type === 'fibonacci') return placeAnchor(drawing, 'swingHigh', point);
  if (drawing.type === 'longPosition' || drawing.type === 'shortPosition') {
    const risk = Math.abs(drawing.entryPrice - point.price);
    const reward = drawing.type === 'longPosition' ? risk : -risk;
    return { ...drawing, stopLossPrice: point.price, takeProfitPrice: drawing.entryPrice + reward };
  }
  return placeAnchor(drawing, 'end', point);
};

export const placeThirdPoint = (drawing: Drawing, point: AnchorPoint): Drawing => placeAnchor(drawing, 'width', point);

export const isEmptyDrawing = (drawing: Drawing): boolean => {
  if (drawing.type === 'pencil' || drawing.type === 'highlighter') return drawing.points.length < 2;
  const [first, second] = getDrawingAnchors(drawing);
  if (!first || !second) return false;
  const hasNoWidth = first.index === second.index;
  const hasNoHeight = first.price === second.price;
  return isFilledShape(drawing) && drawing.type !== 'channel' ? hasNoWidth || hasNoHeight : hasNoWidth && hasNoHeight;
};

interface DrawingDrag {
  original: Drawing;
  handle: AnchorHandle | null;
  from: AnchorPoint;
  to: AnchorPoint;
  klines: readonly KlineWithTime[];
}

export const dragDrawing = ({ original, handle, from, to, klines }: DrawingDrag): Drawing => {
  const movesAsAWhole = handle === null || isFreehandType(original.type) || isSingleClickType(original.type);
  return movesAsAWhole
    ? translateDrawing(original, { index: to.index - from.index, price: to.price - from.price }, klines)
    : placeAnchor(original, handle, to);
};
