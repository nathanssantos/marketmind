import type { TrendLineDrawing } from '@marketmind/chart-studies';
import { DRAWING_COLORS } from '@marketmind/chart-studies';
import { applyDrawingStyle, extendLineToEdges, mapTwoPointCoords } from '@renderer/utils/canvas/canvasHelpers';
import type { DrawingToRender } from './drawingToRender';

export const renderTrendLine = ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }: DrawingToRender<TrendLineDrawing>): void => {
  const { x1, y1, x2, y2 } = mapTwoPointCoords(drawing, mapper);
  const [lx, ly, rx, ry] = extendLineToEdges({ sx: x1, sy: y1, ex: x2, ey: y2, chartWidth, chartHeight });

  ctx.save();
  applyDrawingStyle({ ctx, drawing, isSelected, defaultColor: DRAWING_COLORS.trendLine });
  ctx.beginPath();
  ctx.moveTo(lx, ly);
  ctx.lineTo(rx, ry);
  ctx.stroke();
  ctx.restore();
};
