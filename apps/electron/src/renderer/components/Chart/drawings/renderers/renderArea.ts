import type { AreaDrawing } from '@marketmind/chart-studies';
import { DRAWING_COLORS, showsPart } from '@marketmind/chart-studies';
import { mapTwoPointCoords } from '@renderer/utils/canvas/canvasHelpers';
import { hexToRgba } from '@renderer/utils/canvas/cssColor';
import { FILL_OPACITY } from '@shared/constants';
import { MEASUREMENT_FONT, MEASUREMENT_PADDING, measurementLabelOf } from './measurement';
import type { DrawingToRender } from './drawingToRender';

const LABEL_HEIGHT = 18;
const LABEL_OFFSET_Y = 20;
const LABEL_TEXT_OFFSET_Y = 18;
const BORDER_DASH = [4, 4] as const;
const BORDER_WIDTH = 1;

export const renderArea = ({ ctx, drawing, mapper, isSelected, colors, barsLabel }: DrawingToRender<AreaDrawing>): void => {
  const { x1, y1, x2, y2 } = mapTwoPointCoords(drawing, mapper);

  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const w = Math.abs(x2 - x1);
  const h = Math.abs(y2 - y1);

  ctx.save();

  if (showsPart(drawing, 'fill')) {
    ctx.fillStyle = drawing.color
      ? hexToRgba(drawing.color, FILL_OPACITY.AREA)
      : colors.drawing.areaFill;
    ctx.fillRect(left, top, w, h);
  }
  if (showsPart(drawing, 'border')) {
    ctx.strokeStyle = isSelected ? DRAWING_COLORS.selected : (drawing.color ?? colors.crosshair);
    ctx.lineWidth = drawing.lineWidth ?? BORDER_WIDTH;
    ctx.setLineDash([...BORDER_DASH]);
    ctx.strokeRect(left, top, w, h);
  }

  const isPositive = drawing.endPrice >= drawing.startPrice;

  ctx.setLineDash([]);
  ctx.font = MEASUREMENT_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  const label = measurementLabelOf(drawing, barsLabel);

  const textWidth = ctx.measureText(label).width;
  ctx.fillStyle = colors.drawing.labelBg;
  ctx.fillRect(left, top - LABEL_OFFSET_Y, textWidth + MEASUREMENT_PADDING * 2, LABEL_HEIGHT);
  ctx.fillStyle = isPositive ? colors.bullish : colors.bearish;
  ctx.fillText(label, left + MEASUREMENT_PADDING, top - LABEL_TEXT_OFFSET_Y);

  ctx.restore();
};
