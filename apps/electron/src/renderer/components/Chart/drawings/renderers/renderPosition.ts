import type { LongPositionDrawing, ShortPositionDrawing } from '@marketmind/chart-studies';
import { resolveDrawingIndex } from '@marketmind/chart-studies';
import { formatSignedPercent, resultPercentAt } from '../../signedPercent';
import { formatDrawingPrice } from './drawingPriceFormat';
import type { DrawingToRender } from './drawingToRender';

const ENTRY_COLOR = '#2196F3';
const PROFIT_COLOR = 'rgba(34, 197, 94, 0.15)';
const LOSS_COLOR = 'rgba(239, 68, 68, 0.15)';
const PROFIT_LINE_COLOR = '#22c55e';
const LOSS_LINE_COLOR = '#ef4444';
const WARNING_COLOR = '#f59e0b';
const PROFIT_BADGE_COLOR = 'rgba(34, 197, 94, 0.9)';
const LOSS_BADGE_COLOR = 'rgba(239, 68, 68, 0.9)';
const BADGE_TEXT_COLOR = '#ffffff';
const RISK_TEXT_COLOR = '#cbd5e0';
const LABEL_DECIMALS_BELOW_ONE = 6;
const LABEL_FONT_SIZE = 11;
const LABEL_FONT = `${LABEL_FONT_SIZE}px monospace`;
const BADGE_FONT = '10px monospace';
const BADGE_HEIGHT = 16;
const BADGE_PADDING = 4;
const BADGE_RADIUS = 3;
const LINE_DASH = [4, 3];
const LABEL_MARGIN_RIGHT = 8;
const LABEL_PILL_PAD_X = 5;
const LABEL_PILL_PAD_Y = 2;
const LABEL_PILL_BG = 'rgba(0, 0, 0, 0.55)';
const LABEL_LINE_OFFSET = 11;
const TICKET_BTN_SIZE = 18;
const TICKET_BTN_GAP = 6;
const TICKET_BTN_RADIUS = 4;
const TICKET_BTN_FONT = 'bold 12px monospace';
const RR_BLOCK_LINE_HEIGHT = 14;
const RR_BLOCK_PAD_X = 6;
const RR_BLOCK_PAD_Y = 4;
const RR_BLOCK_RADIUS = 3;
const RR_BLOCK_BG = 'rgba(0, 0, 0, 0.55)';
const SELECTION_ALPHA = 0.3;
const SELECTION_LINE_WIDTH = 2;

export interface TicketButtonRef {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PositionRiskContext {
  exposurePercent: number;
  warningThresholdPct: number;
}

type PositionDrawing = LongPositionDrawing | ShortPositionDrawing;

const formatRewardToRisk = (entry: number, stopLoss: number, takeProfit: number): string => {
  const risk = Math.abs(entry - stopLoss);
  if (risk === 0) return 'R:R --';
  const reward = Math.abs(takeProfit - entry);
  return `R:R 1:${(reward / risk).toFixed(2)}`;
};

const formatLabelPrice = (price: number): string => formatDrawingPrice(price, LABEL_DECIMALS_BELOW_ONE);

const drawPillLabel = (
  ctx: CanvasRenderingContext2D,
  text: string,
  rightX: number,
  centerY: number,
  textColor: string,
): void => {
  const width = ctx.measureText(text).width + LABEL_PILL_PAD_X * 2;
  const height = LABEL_FONT_SIZE + LABEL_PILL_PAD_Y * 2;
  ctx.fillStyle = LABEL_PILL_BG;
  ctx.beginPath();
  ctx.roundRect(rightX - width, centerY - height / 2, width, height, BADGE_RADIUS);
  ctx.fill();
  ctx.fillStyle = textColor;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, rightX - LABEL_PILL_PAD_X, centerY);
};

const drawPercentBadge = (ctx: CanvasRenderingContext2D, text: string, rightX: number, centerY: number, bgColor: string): void => {
  const width = ctx.measureText(text).width + BADGE_PADDING * 2;
  ctx.fillStyle = bgColor;
  ctx.beginPath();
  ctx.roundRect(rightX - width, centerY - BADGE_HEIGHT / 2, width, BADGE_HEIGHT, BADGE_RADIUS);
  ctx.fill();
  ctx.fillStyle = BADGE_TEXT_COLOR;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, rightX - BADGE_PADDING, centerY);
};

interface PriceBand {
  ctx: CanvasRenderingContext2D;
  startX: number;
  endX: number;
  y1: number;
  y2: number;
  color: string;
}

const fillBetween = ({ ctx, startX, endX, y1, y2, color }: PriceBand): void => {
  const top = Math.min(y1, y2);
  ctx.fillStyle = color;
  ctx.fillRect(startX, top, endX - startX, Math.max(y1, y2) - top);
};

const strokePriceLine = (ctx: CanvasRenderingContext2D, startX: number, endX: number, y: number, color: string): void => {
  ctx.strokeStyle = color;
  ctx.beginPath();
  ctx.moveTo(startX, y);
  ctx.lineTo(endX, y);
  ctx.stroke();
};

const drawTicketButton = (
  ctx: CanvasRenderingContext2D,
  x: number,
  entryY: number,
  color: string,
  ticketButtonRef: TicketButtonRef | undefined,
): void => {
  const y = entryY - LABEL_LINE_OFFSET - TICKET_BTN_SIZE / 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.roundRect(x, y, TICKET_BTN_SIZE, TICKET_BTN_SIZE, TICKET_BTN_RADIUS);
  ctx.fill();
  ctx.font = TICKET_BTN_FONT;
  ctx.fillStyle = BADGE_TEXT_COLOR;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('→', x + TICKET_BTN_SIZE / 2, y + TICKET_BTN_SIZE / 2);
  if (!ticketButtonRef) return;
  ticketButtonRef.x = x;
  ticketButtonRef.y = y;
  ticketButtonRef.width = TICKET_BTN_SIZE;
  ticketButtonRef.height = TICKET_BTN_SIZE;
};

interface RewardToRiskBlock {
  ctx: CanvasRenderingContext2D;
  rewardToRiskText: string;
  risk: PositionRiskContext | null;
  rightX: number;
  centerY: number;
  color: string;
}

const drawRewardToRiskBlock = ({ ctx, rewardToRiskText, risk, rightX, centerY, color }: RewardToRiskBlock): void => {
  const exceedsWarning = risk !== null && risk.exposurePercent > risk.warningThresholdPct;
  const warningMark = exceedsWarning ? '⚠ ' : '';
  const riskText = risk ? `${warningMark}Risk: ${risk.exposurePercent.toFixed(2)}%` : null;

  ctx.font = BADGE_FONT;
  const rewardToRiskWidth = ctx.measureText(rewardToRiskText).width;
  const riskWidth = riskText === null ? 0 : ctx.measureText(riskText).width;
  const lineCount = riskText === null ? 1 : 2;
  const width = Math.max(rewardToRiskWidth, riskWidth) + RR_BLOCK_PAD_X * 2;
  const height = RR_BLOCK_LINE_HEIGHT * lineCount + RR_BLOCK_PAD_Y * 2;
  const x = rightX - width;
  const y = centerY - height / 2;

  ctx.fillStyle = RR_BLOCK_BG;
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, RR_BLOCK_RADIUS);
  ctx.fill();

  const textX = x + width - RR_BLOCK_PAD_X;
  const firstLineY = y + RR_BLOCK_PAD_Y + RR_BLOCK_LINE_HEIGHT / 2;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(rewardToRiskText, textX, firstLineY);

  if (riskText === null) return;
  ctx.fillStyle = exceedsWarning ? WARNING_COLOR : RISK_TEXT_COLOR;
  ctx.fillText(riskText, textX, firstLineY + RR_BLOCK_LINE_HEIGHT);
};

interface SelectionOutline {
  ctx: CanvasRenderingContext2D;
  startX: number;
  endX: number;
  top: number;
  bottom: number;
  color: string;
}

const drawSelectionOutline = ({ ctx, startX, endX, top, bottom, color }: SelectionOutline): void => {
  ctx.strokeStyle = color;
  ctx.lineWidth = SELECTION_LINE_WIDTH;
  ctx.setLineDash([]);
  ctx.globalAlpha = SELECTION_ALPHA;
  ctx.strokeRect(startX, top, endX - startX, bottom - top);
  ctx.globalAlpha = 1;
};

const isProfitAt = (price: number, { type, entryPrice }: PositionDrawing): boolean =>
  type === 'longPosition' ? price > entryPrice : price < entryPrice;

export const renderPosition = ({ ctx, drawing, mapper, isSelected, chartWidth, ticketButton: ticketButtonRef, getRiskContext }: DrawingToRender<PositionDrawing>): void => {
  const risk = getRiskContext(drawing.entryPrice, drawing.stopLossPrice);
  const isLong = drawing.type === 'longPosition';
  const { entryPrice, stopLossPrice, takeProfitPrice, entryIndex, entryTime } = drawing;
  const color = drawing.color ?? ENTRY_COLOR;

  const entryY = mapper.priceToY(entryPrice);
  const slY = mapper.priceToY(stopLossPrice);
  const tpY = mapper.priceToY(takeProfitPrice);
  const startX = mapper.indexToCenterX(resolveDrawingIndex(entryIndex, entryTime, mapper));

  const isSlProfit = isProfitAt(stopLossPrice, drawing);
  const isTpProfit = isProfitAt(takeProfitPrice, drawing);

  ctx.save();

  fillBetween({ ctx, startX, endX: chartWidth, y1: entryY, y2: slY, color: isSlProfit ? PROFIT_COLOR : LOSS_COLOR });
  fillBetween({ ctx, startX, endX: chartWidth, y1: entryY, y2: tpY, color: isTpProfit ? PROFIT_COLOR : LOSS_COLOR });

  ctx.setLineDash(LINE_DASH);
  ctx.lineWidth = drawing.lineWidth ?? 1;
  strokePriceLine(ctx, startX, chartWidth, entryY, color);
  strokePriceLine(ctx, startX, chartWidth, slY, LOSS_LINE_COLOR);
  strokePriceLine(ctx, startX, chartWidth, tpY, PROFIT_LINE_COLOR);
  ctx.setLineDash([]);

  const labelX = chartWidth - LABEL_MARGIN_RIGHT;
  const ticketButtonX = labelX - TICKET_BTN_SIZE;
  const entryText = `${isLong ? 'LONG' : 'SHORT'} ${formatLabelPrice(entryPrice)}`;
  ctx.font = LABEL_FONT;
  drawPillLabel(ctx, `SL ${formatLabelPrice(stopLossPrice)}`, labelX, slY - LABEL_LINE_OFFSET, LOSS_LINE_COLOR);
  drawPillLabel(ctx, entryText, ticketButtonX - TICKET_BTN_GAP, entryY - LABEL_LINE_OFFSET, color);
  drawPillLabel(ctx, `TP ${formatLabelPrice(takeProfitPrice)}`, labelX, tpY - LABEL_LINE_OFFSET, PROFIT_LINE_COLOR);

  const slPercentText = formatSignedPercent(resultPercentAt(stopLossPrice, entryPrice, isLong));
  const tpPercentText = formatSignedPercent(resultPercentAt(takeProfitPrice, entryPrice, isLong));
  ctx.font = BADGE_FONT;
  drawPercentBadge(ctx, slPercentText, labelX, slY + LABEL_LINE_OFFSET, isSlProfit ? PROFIT_BADGE_COLOR : LOSS_BADGE_COLOR);
  drawPercentBadge(ctx, tpPercentText, labelX, tpY + LABEL_LINE_OFFSET, isTpProfit ? PROFIT_BADGE_COLOR : LOSS_BADGE_COLOR);

  drawTicketButton(ctx, ticketButtonX, entryY, color, ticketButtonRef);

  const rewardToRiskText = formatRewardToRisk(entryPrice, stopLossPrice, takeProfitPrice);
  drawRewardToRiskBlock({ ctx, rewardToRiskText, risk, rightX: labelX, centerY: (entryY + tpY) / 2, color });

  if (isSelected) drawSelectionOutline({ ctx, startX, endX: chartWidth, top: Math.min(entryY, slY, tpY), bottom: Math.max(entryY, slY, tpY), color });

  ctx.restore();
};
