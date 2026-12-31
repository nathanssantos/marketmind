import type { RayDrawing } from '@marketmind/chart-studies';
import { DRAWING_COLORS } from '@marketmind/chart-studies';
import { applyDrawingStyle, extendRayToEdge, mapTwoPointCoords } from '@renderer/utils/canvas/canvasHelpers';
import type { DrawingToRender } from './drawingToRender';

export const renderRay = ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }: DrawingToRender<RayDrawing>): void => {
  const { x1, y1, x2, y2 } = mapTwoPointCoords(drawing, mapper);

  const [edgeX, edgeY] = extendRayToEdge({ startX: x1, startY: y1, throughX: x2, throughY: y2, chartWidth, chartHeight });

  ctx.save();
  applyDrawingStyle({ ctx, drawing, isSelected, defaultColor: DRAWING_COLORS.ray });
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(edgeX, edgeY);
  ctx.stroke();
  ctx.restore();
};
