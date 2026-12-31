import type { PitchforkDrawing, CoordinateMapper } from '@marketmind/chart-studies';
import { DRAWING_COLORS, resolveDrawingIndex } from '@marketmind/chart-studies';
import { applyDrawingStyle, extendLineToEdges, mapTwoPointCoords } from '@renderer/utils/canvas/canvasHelpers';

export const renderPitchfork = (
  ctx: CanvasRenderingContext2D,
  drawing: PitchforkDrawing,
  mapper: CoordinateMapper,
  isSelected: boolean,
  chartWidth: number,
  chartHeight: number,
): void => {
  const { x1, y1, x2, y2 } = mapTwoPointCoords(drawing, mapper);
  const x3 = mapper.indexToCenterX(resolveDrawingIndex(drawing.widthIndex, drawing.widthTime, mapper));
  const y3 = mapper.priceToY(drawing.widthPrice);

  const mx = (x2 + x3) / 2;
  const my = (y2 + y3) / 2;

  ctx.save();
  applyDrawingStyle(ctx, drawing, isSelected, DRAWING_COLORS.pitchfork);

  for (const [x, y] of [[x1, y1], [x2, y2], [x3, y3]] as const) {
    const [leftX, leftY, rightX, rightY] = extendLineToEdges(x, y, x + mx - x1, y + my - y1, chartWidth, chartHeight);
    ctx.beginPath();
    ctx.moveTo(leftX, leftY);
    ctx.lineTo(rightX, rightY);
    ctx.stroke();
  }

  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.5;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x3, y3);
  ctx.stroke();

  ctx.restore();
};
