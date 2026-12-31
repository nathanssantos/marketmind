import type { PencilDrawing, CoordinateMapper } from '@marketmind/chart-studies';
import { DRAWING_COLORS } from '@marketmind/chart-studies';
import { applyDrawingStyle } from '@renderer/utils/canvas/canvasHelpers';
import { strokeFreehandPath } from './strokeFreehandPath';

export const renderPencil = (
  ctx: CanvasRenderingContext2D,
  drawing: PencilDrawing,
  mapper: CoordinateMapper,
  isSelected: boolean,
): void => {
  if (drawing.points.length < 2) return;

  ctx.save();
  applyDrawingStyle(ctx, drawing, isSelected, DRAWING_COLORS.pencil);
  strokeFreehandPath(ctx, drawing.points, mapper);
  ctx.restore();
};
