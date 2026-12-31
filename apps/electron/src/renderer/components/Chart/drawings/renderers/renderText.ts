import type { TextDrawing, CoordinateMapper } from '@marketmind/chart-studies';
import { DRAWING_COLORS, TEXT_LINE_HEIGHT } from '@marketmind/chart-studies';
import { resolveDrawingIndex } from '@renderer/utils/canvas/canvasHelpers';

const UNDERLINE_OFFSET = 2;

export const renderText = (
  ctx: CanvasRenderingContext2D,
  drawing: TextDrawing,
  mapper: CoordinateMapper,
  isSelected: boolean,
): void => {
  if (!drawing.text) return;

  const x = mapper.indexToCenterX(resolveDrawingIndex(drawing.index, drawing.time, mapper));
  const y = mapper.priceToY(drawing.price);

  ctx.save();
  ctx.font = `${drawing.fontWeight} ${drawing.fontSize}px sans-serif`;
  ctx.fillStyle = isSelected ? DRAWING_COLORS.selected : (drawing.color ?? DRAWING_COLORS.text);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  const lines = drawing.text.split('\n');
  const lineHeight = drawing.fontSize * TEXT_LINE_HEIGHT;
  lines.forEach((line, i) => ctx.fillText(line, x, y - (lines.length - 1 - i) * lineHeight));

  const needsWidth = drawing.textDecoration === 'underline' || isSelected;
  const textWidth = needsWidth ? Math.max(...lines.map((line) => ctx.measureText(line).width)) : 0;

  if (drawing.textDecoration === 'underline') {
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + UNDERLINE_OFFSET);
    ctx.lineTo(x + textWidth, y + UNDERLINE_OFFSET);
    ctx.stroke();
  }

  if (isSelected) {
    const h = lines.length * lineHeight;
    ctx.strokeStyle = DRAWING_COLORS.selected;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(x - 2, y - h - 2, textWidth + 4, h + 4);
    ctx.setLineDash([]);
  }

  ctx.restore();
};
