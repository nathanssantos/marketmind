import { ORDER_LINE_LAYOUT } from '@shared/constants';
import { getReadableTextColor } from './cssColor';
import { drawPillPath } from './pillPath';

const DEFAULT_TAG_WIDTH = 64;

export const drawPriceTag = (
  ctx: CanvasRenderingContext2D,
  priceText: string,
  y: number,
  x: number,
  fillColor: string,
  fixedWidth = DEFAULT_TAG_WIDTH,
  textColor?: string
): { width: number; height: number } => {
  const resolvedTextColor = textColor ?? getReadableTextColor(fillColor);
  const labelHeight = ORDER_LINE_LAYOUT.LABEL_HEIGHT;

  ctx.save();
  ctx.font = '11px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = fillColor;

  drawPillPath(
    ctx,
    x,
    y - labelHeight / 2,
    fixedWidth,
    labelHeight,
    ORDER_LINE_LAYOUT.LABEL_BORDER_RADIUS,
    'right',
  );
  ctx.fill();

  ctx.fillStyle = resolvedTextColor;
  ctx.fillText(priceText, x + ORDER_LINE_LAYOUT.LABEL_PADDING, y + ORDER_LINE_LAYOUT.TEXT_BASELINE_OFFSET);
  ctx.restore();

  return { width: fixedWidth, height: labelHeight };
};

export const drawCurrentPriceTag = (
  ctx: CanvasRenderingContext2D,
  priceText: string,
  timerText: string | null,
  y: number,
  x: number,
  fillColor: string,
  fixedWidth = DEFAULT_TAG_WIDTH,
  textColor?: string
): void => {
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
  drawPillPath(
    ctx,
    x,
    topY,
    fixedWidth,
    totalHeight,
    ORDER_LINE_LAYOUT.LABEL_BORDER_RADIUS,
    'right',
  );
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
