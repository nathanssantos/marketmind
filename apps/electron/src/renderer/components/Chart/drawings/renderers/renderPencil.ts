import type { PencilDrawing } from '@marketmind/chart-studies';
import { DRAWING_COLORS } from '@marketmind/chart-studies';
import { applyDrawingStyle } from '@renderer/utils/canvas/canvasHelpers';
import { strokeFreehandPath } from './strokeFreehandPath';
import type { DrawingToRender } from './drawingToRender';

export const renderPencil = ({ ctx, drawing, mapper, isSelected }: DrawingToRender<PencilDrawing>): void => {
  if (drawing.points.length < 2) return;

  ctx.save();
  applyDrawingStyle({ ctx, drawing, isSelected, defaultColor: DRAWING_COLORS.pencil });
  strokeFreehandPath(ctx, drawing.points, mapper);
  ctx.restore();
};
