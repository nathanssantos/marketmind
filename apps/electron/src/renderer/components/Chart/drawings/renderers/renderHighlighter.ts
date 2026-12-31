import type { HighlighterDrawing, CoordinateMapper } from '@marketmind/chart-studies';
import { DRAWING_COLORS, DEFAULT_LINE_WIDTH } from '@marketmind/chart-studies';
import { strokeFreehandPath } from './strokeFreehandPath';

const HIGHLIGHTER_WIDTH_RATIO = 6;
const HIGHLIGHTER_ALPHA = 0.35;
const SELECTED_WIDTH_BOOST = 2;

export const renderHighlighter = (
  ctx: CanvasRenderingContext2D,
  drawing: HighlighterDrawing,
  mapper: CoordinateMapper,
  isSelected: boolean,
): void => {
  if (drawing.points.length < 2) return;

  const baseWidth = (drawing.lineWidth ?? DEFAULT_LINE_WIDTH) * HIGHLIGHTER_WIDTH_RATIO;
  ctx.save();
  ctx.globalAlpha = HIGHLIGHTER_ALPHA;
  ctx.strokeStyle = isSelected ? DRAWING_COLORS.selected : (drawing.color ?? DRAWING_COLORS.highlighter);
  ctx.lineWidth = isSelected ? baseWidth + SELECTED_WIDTH_BOOST : baseWidth;
  strokeFreehandPath(ctx, drawing.points, mapper);
  ctx.restore();
};
