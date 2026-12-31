import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { ORDER_LINE_COLORS, ORDER_LINE_LAYOUT } from '@shared/constants';
import type { TagDirection } from './infoTag';

const BADGE_PADDING = 4;
const BADGE_HEIGHT = 14;
const FLASH_LINE_WIDTH = 2;

export const isSLInProfitZone = (isLong: boolean, entryPrice: number, slPrice: number): boolean =>
  isLong ? slPrice > entryPrice : slPrice < entryPrice;

export const positionLineColor = (isLong: boolean): string =>
  isLong ? ORDER_LINE_COLORS.POSITION_LONG_LINE : ORDER_LINE_COLORS.POSITION_SHORT_LINE;

export const positionFillColor = (isLong: boolean): string =>
  isLong ? ORDER_LINE_COLORS.POSITION_LONG_FILL : ORDER_LINE_COLORS.POSITION_SHORT_FILL;

export const directionOnScreen = (isLong: boolean, manager: CanvasManager): TagDirection =>
  isLong === manager.isFlipped() ? 'down' : 'up';

export const drawProfitLossArea = (
  ctx: CanvasRenderingContext2D,
  y1: number,
  y2: number,
  chartWidth: number,
  isProfit: boolean,
  startX = 0
): void => {
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);
  const height = maxY - minY;
  if (height <= 0) return;

  const effectiveStartX = Math.max(0, startX);
  const width = chartWidth - effectiveStartX;
  if (width <= 0) return;

  ctx.save();
  ctx.fillStyle = isProfit ? ORDER_LINE_COLORS.PROFIT_AREA : ORDER_LINE_COLORS.LOSS_AREA;
  ctx.fillRect(effectiveStartX, minY, width, height);
  ctx.restore();
};

export const drawPercentBadge = (
  ctx: CanvasRenderingContext2D,
  percentText: string,
  x: number,
  y: number,
  isPositive: boolean
): { width: number; height: number } => {
  const borderRadius = ORDER_LINE_LAYOUT.LABEL_BORDER_RADIUS;
  const percentWidth = ctx.measureText(percentText).width;
  const badgeWidth = percentWidth + BADGE_PADDING * 2;

  ctx.save();
  const bgColor = isPositive ? ORDER_LINE_COLORS.PERCENT_POSITIVE_BG : ORDER_LINE_COLORS.PERCENT_NEGATIVE_BG;

  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(x, y - BADGE_HEIGHT / 2, badgeWidth, BADGE_HEIGHT, borderRadius);
  ctx.fill();

  ctx.fillStyle = ORDER_LINE_COLORS.TEXT_WHITE;
  ctx.fillText(percentText, x + BADGE_PADDING, y + ORDER_LINE_LAYOUT.TEXT_BASELINE_OFFSET);

  ctx.restore();
  return { width: badgeWidth, height: BADGE_HEIGHT };
};

export const drawFlashLine = (
  ctx: CanvasRenderingContext2D,
  flashAlpha: number,
  y: number,
  chartWidth: number
): void => {
  if (flashAlpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = flashAlpha;
  ctx.strokeStyle = ORDER_LINE_COLORS.FLASH_OVERLAY;
  ctx.lineWidth = FLASH_LINE_WIDTH;
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(chartWidth, y);
  ctx.stroke();
  ctx.restore();
};

export const drawHorizontalLine = (
  ctx: CanvasRenderingContext2D,
  y: number,
  chartWidth: number,
  color: string,
  lineWidth = 1,
  dash: number[] | null = null,
): void => {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  if (dash) ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(chartWidth, y);
  ctx.stroke();
  if (dash) ctx.setLineDash([]);
};

export const setStandardFont = (ctx: CanvasRenderingContext2D): void => {
  ctx.font = '11px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
};
