import { INDICATOR_COLORS, INDICATOR_LINE_WIDTHS } from '@shared/constants';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { dashPattern } from '../../dashPattern';
import type { ValueSeries } from '../../seriesValues';
import { queueLastValueTag } from './overlaySeries';
import { firstVisibleIndex, visibleEndIndex } from './priceArea';
import type { GenericRenderer } from './types';
import { numberParam, textParam } from './types';

const UPPER_KEYS = ['upper', 'top', 'high'];
const MIDDLE_KEYS = ['middle', 'basis', 'mid'];
const LOWER_KEYS = ['lower', 'bottom', 'low'];
const MIDDLE_LINE_DASH = dashPattern({ dash: 6, gap: 4 });

interface Point {
  x: number;
  y: number;
}

interface BandPoints {
  upper: Point[];
  middle: Point[];
  lower: Point[];
}

interface BandSeries {
  upper: ValueSeries;
  middle: ValueSeries | undefined;
  lower: ValueSeries;
}

const pickSeries = (values: Record<string, ValueSeries>, candidates: string[]): ValueSeries | undefined => {
  const key = candidates.find((candidate) => values[candidate]);
  return key === undefined ? undefined : values[key];
};

const isPresent = (value: number | null | undefined): value is number => value !== null && value !== undefined;

const bandPointsBetween = (manager: CanvasManager, series: BandSeries, visibleStart: number, visibleEnd: number): BandPoints => {
  const points: BandPoints = { upper: [], middle: [], lower: [] };
  for (let index = visibleStart; index < visibleEnd; index++) {
    const upper = series.upper[index];
    const lower = series.lower[index];
    if (!isPresent(upper) || !isPresent(lower)) continue;
    const x = manager.indexToCenterX(index);
    points.upper.push({ x, y: manager.priceToY(upper) });
    points.lower.push({ x, y: manager.priceToY(lower) });
    const middle = series.middle?.[index];
    if (isPresent(middle)) points.middle.push({ x, y: manager.priceToY(middle) });
  }
  return points;
};

const tracePolyline = (ctx: CanvasRenderingContext2D, points: Point[]): void => {
  let isFirst = true;
  for (const { x, y } of points) {
    if (isFirst) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
    isFirst = false;
  }
};

const strokePolyline = (ctx: CanvasRenderingContext2D, points: Point[], color: string, lineWidth: number): void => {
  if (points.length === 0) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  tracePolyline(ctx, points);
  ctx.stroke();
};

const fillBetweenBands = (ctx: CanvasRenderingContext2D, { upper, lower }: BandPoints): void => {
  if (upper.length < 2) return;
  ctx.fillStyle = INDICATOR_COLORS.BOLLINGER_FILL;
  ctx.beginPath();
  tracePolyline(ctx, upper);
  for (let index = lower.length - 1; index >= 0; index--) {
    const point = lower[index];
    if (point) ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
  ctx.fill();
};

export const renderOverlayBands: GenericRenderer = ({ manager }, input) => {
  const canvasCtx = manager.getContext();
  const upper = pickSeries(input.values, UPPER_KEYS);
  const lower = pickSeries(input.values, LOWER_KEYS);
  if (!canvasCtx || !upper || !lower) return;

  const viewport = manager.getViewport();
  const visibleStart = firstVisibleIndex(viewport);
  const visibleEnd = visibleEndIndex(viewport, manager.getKlines().length);
  if (visibleEnd <= visibleStart) return;

  const color = textParam(input, 'color') ?? INDICATOR_COLORS.BOLLINGER_MIDDLE;
  const lineWidth = numberParam(input, 'lineWidth') ?? INDICATOR_LINE_WIDTHS.OVERLAY;
  const middle = pickSeries(input.values, MIDDLE_KEYS);
  const points = bandPointsBetween(manager, { upper, middle, lower }, visibleStart, visibleEnd);

  fillBetweenBands(canvasCtx, points);
  strokePolyline(canvasCtx, points.upper, color, lineWidth);
  strokePolyline(canvasCtx, points.lower, color, lineWidth);
  if (points.middle.length > 0) {
    canvasCtx.setLineDash(MIDDLE_LINE_DASH);
    strokePolyline(canvasCtx, points.middle, color, INDICATOR_LINE_WIDTHS.OVERLAY_MIDDLE);
    canvasCtx.setLineDash([]);
  }

  queueLastValueTag(manager, upper, visibleStart, visibleEnd, color);
  queueLastValueTag(manager, lower, visibleStart, visibleEnd, color);
};
