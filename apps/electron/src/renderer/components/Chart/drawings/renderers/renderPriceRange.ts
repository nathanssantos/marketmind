import type { PriceRangeDrawing } from '@marketmind/chart-studies';
import { showsPart } from '@marketmind/chart-studies';
import { applyDrawingStyle, mapTwoPointCoords } from '@renderer/utils/canvas/canvasHelpers';
import { hexToRgba } from '@renderer/utils/canvas/cssColor';
import { FILL_OPACITY, TRADING_COLORS } from '@shared/constants';
import { formatSignedPercent } from '../../signedPercent';
import { percentChangeOf } from './measurement';
import type { DrawingToRender } from './drawingToRender';

const LABEL_FONT = '11px sans-serif';
const LABEL_OFFSET_X = 6;
const LABEL_ROW_OFFSET_Y = 8;
const PRICE_LINE_DASH = [4, 3];

export const renderPriceRange = ({ ctx, drawing, mapper, isSelected }: DrawingToRender<PriceRangeDrawing>): void => {
  const { x1, y1, x2, y2 } = mapTwoPointCoords(drawing, mapper);

  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);
  const width = right - left;
  const height = bottom - top;

  if (width === 0 || height === 0) return;

  const isLong = drawing.endPrice > drawing.startPrice;
  const priceDiff = Math.abs(drawing.endPrice - drawing.startPrice);

  ctx.save();

  if (showsPart(drawing, 'fill')) {
    const directionFill = isLong ? TRADING_COLORS.PROFIT_FILL : TRADING_COLORS.LOSS_FILL;
    ctx.fillStyle = drawing.color ? hexToRgba(drawing.color, FILL_OPACITY.PRICE_RANGE) : directionFill;
    ctx.fillRect(left, top, width, height);
  }

  if (showsPart(drawing, 'border')) {
    const defaultColor = isLong ? TRADING_COLORS.PROFIT : TRADING_COLORS.LOSS;
    applyDrawingStyle({ ctx, drawing, isSelected, defaultColor });
    ctx.strokeRect(left, top, width, height);

    ctx.setLineDash(PRICE_LINE_DASH);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(left, y1);
    ctx.lineTo(right, y1);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  ctx.font = LABEL_FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const labelX = right + LABEL_OFFSET_X;
  const middleY = (y1 + y2) / 2;
  ctx.fillStyle = isLong ? TRADING_COLORS.PROFIT : TRADING_COLORS.LOSS;
  ctx.fillText(formatSignedPercent(percentChangeOf(drawing)), labelX, middleY - LABEL_ROW_OFFSET_Y);
  ctx.fillStyle = TRADING_COLORS.LABEL_TEXT;
  ctx.fillText(priceDiff.toFixed(2), labelX, middleY + LABEL_ROW_OFFSET_Y);

  ctx.restore();
};
