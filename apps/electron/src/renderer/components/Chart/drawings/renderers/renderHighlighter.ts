import type { HighlighterDrawing, CoordinateMapper } from '@marketmind/chart-studies';
import { DRAWING_COLORS, DEFAULT_LINE_WIDTH } from '@marketmind/chart-studies';
import { strokeFreehandPath } from './strokeFreehandPath';

export const renderHighlighter = (
  ctx: CanvasRenderingContext2D,
  drawing: HighlighterDrawing,
  mapper: CoordinateMapper,
  isSelected: boolean,
): void => {
  if (drawing.points.length < 2) return;

  const baseWidth = (drawing.lineWidth ?? DEFAULT_LINE_WIDTH) * 6;
  ctx.save();
  ctx.globalAlpha = 0.35;
  ctx.strokeStyle = isSelected ? DRAWING_COLORS.selected : (drawing.color ?? DRAWING_COLORS.highlighter);
  ctx.lineWidth = isSelected ? baseWidth + 2 : baseWidth;
  strokeFreehandPath(ctx, drawing.points, mapper);
  ctx.restore();
};
