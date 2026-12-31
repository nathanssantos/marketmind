import type { ChannelDrawing } from '@marketmind/chart-studies';
import { DRAWING_COLORS, showsPart, resolveDrawingIndex } from '@marketmind/chart-studies';
import { applyDrawingStyle, extendLineToEdges, mapTwoPointCoords } from '@renderer/utils/canvas/canvasHelpers';
import { hexToRgba } from '@renderer/utils/canvas/cssColor';
import { FILL_OPACITY, LINE_DASHES } from '@shared/constants';
import type { DrawingToRender } from './drawingToRender';

const MIDDLE_LINE_WIDTH_RATIO = 0.6;
const MIDDLE_LINE_ALPHA = 0.5;

export const renderChannel = ({ ctx, drawing, mapper, isSelected, chartWidth, chartHeight }: DrawingToRender<ChannelDrawing>): void => {
  const { x1, y1, x2, y2 } = mapTwoPointCoords(drawing, mapper);
  const wx = mapper.indexToCenterX(resolveDrawingIndex(drawing.widthIndex, drawing.widthTime, mapper));
  const wy = mapper.priceToY(drawing.widthPrice);

  const dx = x2 - x1;
  const dy = y2 - y1;

  const strokeParallelThrough = (x: number, y: number): void => {
    const [leftX, leftY, rightX, rightY] = extendLineToEdges({ sx: x, sy: y, ex: x + dx, ey: y + dy, chartWidth, chartHeight });
    ctx.beginPath();
    ctx.moveTo(leftX, leftY);
    ctx.lineTo(rightX, rightY);
    ctx.stroke();
  };

  ctx.save();

  if (showsPart(drawing, 'fill')) {
    const length = Math.hypot(dx, dy);
    const reach = Math.hypot(x1, y1) + Math.hypot(wx, wy) + Math.hypot(chartWidth, chartHeight);
    const reachX = length === 0 ? 0 : (dx / length) * reach;
    const reachY = length === 0 ? 0 : (dy / length) * reach;
    ctx.fillStyle = hexToRgba(drawing.color ?? DRAWING_COLORS.channel, FILL_OPACITY.CHANNEL);
    ctx.beginPath();
    ctx.moveTo(x1 - reachX, y1 - reachY);
    ctx.lineTo(x1 + reachX, y1 + reachY);
    ctx.lineTo(wx + reachX, wy + reachY);
    ctx.lineTo(wx - reachX, wy - reachY);
    ctx.closePath();
    ctx.fill();
  }

  if (showsPart(drawing, 'border')) {
    const baseWidth = applyDrawingStyle({ ctx, drawing, isSelected, defaultColor: DRAWING_COLORS.channel });
    strokeParallelThrough(x1, y1);
    strokeParallelThrough(wx, wy);

    ctx.lineWidth = baseWidth * MIDDLE_LINE_WIDTH_RATIO;
    ctx.globalAlpha = MIDDLE_LINE_ALPHA;
    ctx.setLineDash([...LINE_DASHES.STANDARD]);
    strokeParallelThrough((x1 + wx) / 2, (y1 + wy) / 2);
  }

  ctx.restore();
};
