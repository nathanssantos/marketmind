import type { CoordinateMapper, Drawing } from '@marketmind/chart-studies';
import { DRAWING_COLORS, HANDLE_RADIUS, getDrawingAnchors, resolveDrawingIndex } from '@marketmind/chart-studies';

const FULL_CIRCLE = Math.PI * 2;
const MAGNET_ANCHOR_RADIUS = 4;

export interface HandlePoint {
  x: number;
  y: number;
  index: number;
  price: number;
  time?: number;
}

export const getHandlePoints = (drawing: Drawing, mapper: CoordinateMapper): HandlePoint[] =>
  getDrawingAnchors(drawing).map(({ index, price, time }) => ({
    x: mapper.indexToCenterX(resolveDrawingIndex(index, time, mapper)),
    y: mapper.priceToY(price),
    index,
    price,
    time,
  }));

export const renderDrawingHandles = (
  ctx: CanvasRenderingContext2D,
  drawing: Drawing,
  mapper: CoordinateMapper,
): void => {
  const points = getHandlePoints(drawing, mapper);

  ctx.save();
  for (const pt of points) {
    ctx.fillStyle = DRAWING_COLORS.handle;
    ctx.strokeStyle = DRAWING_COLORS.handleStroke;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, HANDLE_RADIUS, 0, FULL_CIRCLE);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
};

export const renderMagnetAnchors = (
  ctx: CanvasRenderingContext2D,
  drawing: Drawing,
  mapper: CoordinateMapper,
): void => {
  const points = getHandlePoints(drawing, mapper);
  if (points.length === 0) return;

  ctx.save();
  ctx.fillStyle = DRAWING_COLORS.magnetAnchor ?? 'rgba(255, 196, 0, 0.85)';
  ctx.strokeStyle = DRAWING_COLORS.magnetAnchorStroke ?? 'rgba(0, 0, 0, 0.5)';
  ctx.lineWidth = 1;
  for (const pt of points) {
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, MAGNET_ANCHOR_RADIUS, 0, FULL_CIRCLE);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
};
