import type { RayDrawing, CoordinateMapper } from '@marketmind/chart-studies';
import { DRAWING_COLORS } from '@marketmind/chart-studies';
import { applyDrawingStyle, extendRayToEdge, mapTwoPointCoords } from '@renderer/utils/canvas/canvasHelpers';

export const renderRay = (
  ctx: CanvasRenderingContext2D,
  drawing: RayDrawing,
  mapper: CoordinateMapper,
  isSelected: boolean,
  chartWidth: number,
  chartHeight: number,
): void => {
  const { x1, y1, x2, y2 } = mapTwoPointCoords(drawing, mapper);

  const [edgeX, edgeY] = extendRayToEdge(x1, y1, x2, y2, chartWidth, chartHeight);

  ctx.save();
  applyDrawingStyle(ctx, drawing, isSelected, DRAWING_COLORS.ray);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(edgeX, edgeY);
  ctx.stroke();
  ctx.restore();
};
