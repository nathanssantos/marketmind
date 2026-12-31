export type {
  DrawingType,
  DrawingBase,
  LineDrawing,
  RulerDrawing,
  RectangleDrawing,
  AreaDrawing,
  PencilDrawing,
  FibonacciLevel,
  FibonacciDrawing,
  ArrowDrawing,
  RayDrawing,
  ChannelDrawing,
  HorizontalLineDrawing,
  TextDrawing,
  TrendLineDrawing,
  PriceRangeDrawing,
  VerticalLineDrawing,
  HighlighterDrawing,
  EllipseDrawing,
  PitchforkDrawing,
  GannFanDrawing,
  LongPositionDrawing,
  ShortPositionDrawing,
  Drawing,
  FilledShapeDrawing,
  ShapePart,
  DrawingHandle,
  CoordinateMapper,
} from './types';

export {
  HIT_THRESHOLD,
  HANDLE_RADIUS,
  HANDLE_HIT_RADIUS,
  PENCIL_HIT_THRESHOLD,
  DRAWING_COLORS,
  DEFAULT_LINE_WIDTH,
  DEFAULT_FONT_SIZE,
  TEXT_LINE_HEIGHT,
  GANN_ANGLES,
} from './constants';

export {
  pointToLineDistance,
  pointInRect,
  pointNearRectBorder,
  pointNearPath,
  pointNearHandle,
  hitTestDrawing,
  hitTestDrawings,
} from './hit-testing';
export type { HitTestResult } from './hit-testing';

export {
  serializeDrawingData,
  deserializeDrawingData,
} from './serialization';

export { isFilledShape, showsPart, togglePart } from './shapeParts';
export {
  createDrawingResolver,
  getDrawingAnchors,
  moveDrawingAnchor,
  resolveAnchor,
  resolveDrawingIndices,
  translateDrawing,
} from './anchors';
export type { AnchorHandle, AnchorPoint, DrawingAnchor, DrawingResolver } from './anchors';
export {
  GOLDEN_ZONE_END,
  GOLDEN_ZONE_START,
  fibonacciLegOf,
  fibonacciLinesOf,
  fibonacciPriceAt,
} from './fibonacciLines';
export type { FibonacciLine } from './fibonacciLines';
export { klineIndexAt, klineTimeAt } from './klineTimeline';
export type { KlineWithTime } from './klineTimeline';
export { resolveDrawingIndex } from './resolveIndex';
