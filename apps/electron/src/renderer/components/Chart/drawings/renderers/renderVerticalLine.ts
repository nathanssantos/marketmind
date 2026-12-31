import type { VerticalLineDrawing } from '@marketmind/chart-studies';
import { DRAWING_COLORS, resolveDrawingIndex } from '@marketmind/chart-studies';
import { applyDrawingStyle } from '@renderer/utils/canvas/canvasHelpers';
import { LINE_DASHES } from '@shared/constants';
import type { DrawingToRender } from './drawingToRender';

export const renderVerticalLine = ({ ctx, drawing, mapper, isSelected, chartHeight }: DrawingToRender<VerticalLineDrawing>): void => {
  const x = mapper.indexToCenterX(resolveDrawingIndex(drawing.index, drawing.time, mapper));
  ctx.save();
  applyDrawingStyle({ ctx, drawing, isSelected, defaultColor: DRAWING_COLORS.verticalLine });
  ctx.setLineDash([...LINE_DASHES.STANDARD]);
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, chartHeight);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
};
