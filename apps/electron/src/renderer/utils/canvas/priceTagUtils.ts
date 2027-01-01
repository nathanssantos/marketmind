import { ORDER_LINE_LAYOUT } from '@shared/constants';
import { getReadableTextColor } from './cssColor';
import { drawPillPath } from './pillPath';

const DEFAULT_TAG_WIDTH = 64;

interface PriceTag {
  ctx: CanvasRenderingContext2D;
  priceText: string;
  y: number;
  x: number;
  fillColor: string;
  fixedWidth?: number;
  textColor?: string;
}

export const drawPriceTag = ({ ctx, priceText, y, x, fillColor, fixedWidth = DEFAULT_TAG_WIDTH, textColor }: PriceTag): { width: number; height: number } => {
  const resolvedTextColor = textColor ?? getReadableTextColor(fillColor);
  const labelHeight = ORDER_LINE_LAYOUT.LABEL_HEIGHT;

  ctx.save();
  ctx.font = '11px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fillColor;

  drawPillPath({
    ctx,
    x,
    y: y - labelHeight / 2,
    width: fixedWidth,
    height: labelHeight,
    radius: ORDER_LINE_LAYOUT.LABEL_BORDER_RADIUS,
    flatEdge: 'right',
  });
  ctx.fill();

  ctx.fillStyle = resolvedTextColor;
  ctx.fillText(priceText, x + ORDER_LINE_LAYOUT.LABEL_PADDING, y + ORDER_LINE_LAYOUT.TEXT_BASELINE_OFFSET);
  ctx.restore();

  return { width: fixedWidth, height: labelHeight };
};

interface CurrentPriceTag {
  ctx: CanvasRenderingContext2D;
  priceText: string;
  timerText: string | null;
  y: number;
  x: number;
  fillColor: string;
  fixedWidth?: number;
  textColor?: string;
}

export const drawCurrentPriceTag = ({ ctx, priceText, timerText, y, x, fillColor, fixedWidth = DEFAULT_TAG_WIDTH, textColor }: CurrentPriceTag): void => {
  const resolvedTextColor = textColor ?? getReadableTextColor(fillColor);
  const priceHeight = ORDER_LINE_LAYOUT.LABEL_HEIGHT;
  const timerHeight = ORDER_LINE_LAYOUT.TIMER_HEIGHT;
  const timerGap = ORDER_LINE_LAYOUT.TIMER_GAP;

  const totalHeight = timerText ? priceHeight + timerGap + timerHeight : priceHeight;
  const topY = y - priceHeight / 2;

  ctx.save();
  ctx.font = '11px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  ctx.fillStyle = fillColor;
  drawPillPath({ ctx, x, y: topY, width: fixedWidth, height: totalHeight, radius: ORDER_LINE_LAYOUT.LABEL_BORDER_RADIUS, flatEdge: 'right' });
  ctx.fill();

  ctx.fillStyle = resolvedTextColor;
  ctx.fillText(priceText, x + ORDER_LINE_LAYOUT.LABEL_PADDING, y + ORDER_LINE_LAYOUT.TEXT_BASELINE_OFFSET);

  if (timerText) {
    ctx.fillText(
      timerText,
      x + ORDER_LINE_LAYOUT.LABEL_PADDING,
      y + priceHeight / 2 + timerGap + timerHeight / 2 + ORDER_LINE_LAYOUT.TEXT_BASELINE_OFFSET,
    );
  }

  ctx.restore();
};
