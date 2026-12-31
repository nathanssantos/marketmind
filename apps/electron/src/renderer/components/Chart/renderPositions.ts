import { calculateBreakevenPrice } from '@marketmind/utils';
import { drawPriceTag } from '@renderer/utils/canvas/priceTagUtils';
import { formatChartPrice } from '@renderer/utils/formatters';
import { drawInfoTag, drawInfoTagFlash, newLeadingButton } from './infoTag';
import {
  directionOnScreen,
  drawFlashLine,
  drawHorizontalLine,
  drawPercentBadge,
  positionFillColor,
  positionLineColor,
  setStandardFont,
} from './orderLineDrawing';
import { PRICE_TAG_WIDTH, type GroupedPosition, type ScreenBox } from './orderLineTypes';
import { hitAreaOfButton, hitAreaOfTag, highestFlashAlpha, markIfLoading, recordTag, type RenderContext } from './renderContext';
import { formatSignedPercent, resultPercentAt } from './signedPercent';

const BREAKEVEN_LINE_WIDTH = 1;
const BREAKEVEN_DASH_PATTERN = [4, 3];
const GAP_AFTER_TAG = 6;
const GAP_BETWEEN_BADGES = 4;
const PNL_DECIMALS = 2;

const emptyBox = (): ScreenBox => ({ x: 0, y: 0, width: 0, height: 0 });

const breakevenPriceOf = ({ breakevenPrice, avgPrice, netQuantity }: GroupedPosition, takerRate: number): number => {
  if (breakevenPrice && breakevenPrice > 0) return breakevenPrice;
  return calculateBreakevenPrice({ entryPrice: avgPrice, side: netQuantity > 0 ? 'LONG' : 'SHORT', takerRate });
};

const renderBreakevenLine = (rc: RenderContext, position: GroupedPosition): void => {
  const { ctx, manager, chartWidth, chartHeight, breakevenLineColor } = rc;
  const price = breakevenPriceOf(position, rc.breakevenTakerRate);
  if (price === position.avgPrice) return;
  const y = manager.priceToY(price);
  if (y < 0 || y > chartHeight) return;

  ctx.save();
  drawHorizontalLine({ ctx, y, chartWidth, color: breakevenLineColor, lineWidth: BREAKEVEN_LINE_WIDTH, dash: BREAKEVEN_DASH_PATTERN });
  setStandardFont(ctx);
  const direction = directionOnScreen(position.netQuantity > 0, manager);
  drawInfoTag({
    ctx,
    text: 'BE',
    y,
    borderColor: breakevenLineColor,
    bgColor: rc.infoTagBg,
    textColor: rc.infoTagText,
    hasCloseButton: false,
    closeButtonRef: null,
    icon: null,
    isLoading: false,
    timestamp: 0,
    inlineSlTp: null,
    direction,
  });
  ctx.restore();
  rc.priceTags.push({ priceText: formatChartPrice(price), y, fillColor: breakevenLineColor });
};

const positionLabel = ({ netQuantity, orders }: GroupedPosition, isHovered: boolean): string => {
  const label = `${netQuantity > 0 ? 'L' : 'S'} (${Math.abs(netQuantity)})`;
  return isHovered && orders.length > 1 ? `(${orders.length}x) ${label}` : label;
};

const formatPnl = (pnl: number): string => {
  if (pnl === 0) return '0.00';
  return `${pnl >= 0 ? '+' : '-'}${Math.abs(pnl).toFixed(PNL_DECIMALS)}`;
};

const drawResultBadges = (rc: RenderContext, position: GroupedPosition, startX: number, y: number): void => {
  const { avgPrice, netQuantity, leverage, totalPnL } = position;
  const percentOnMargin = resultPercentAt(rc.currentPrice, avgPrice, netQuantity > 0) * leverage;
  const percentBadge = drawPercentBadge({
    ctx: rc.ctx,
    percentText: formatSignedPercent(percentOnMargin),
    x: startX,
    y,
    isPositive: percentOnMargin >= 0,
  });
  drawPercentBadge({
    ctx: rc.ctx,
    percentText: formatPnl(totalPnL),
    x: startX + percentBadge.width + GAP_BETWEEN_BADGES,
    y,
    isPositive: totalPnL >= 0,
  });
};

interface PositionTag {
  rc: RenderContext;
  position: GroupedPosition;
  y: number;
  isHovered: boolean;
  flashAlpha: number;
}

const drawPositionTag = ({ rc, position, y, isHovered, flashAlpha }: PositionTag): void => {
  const [firstOrder] = position.orders;
  if (!firstOrder) return;
  const { ctx } = rc;
  const isLong = position.netQuantity > 0;
  const positionId = `position-${position.symbol}-${isLong ? 'LONG' : 'SHORT'}`;
  const actionsButton = newLeadingButton();
  const slButton = emptyBox();
  const tpButton = emptyBox();

  const tagSize = drawInfoTag({
    ctx,
    text: positionLabel(position, isHovered),
    y,
    borderColor: positionLineColor(isLong),
    bgColor: rc.infoTagBg,
    textColor: rc.infoTagText,
    hasCloseButton: false,
    closeButtonRef: null,
    icon: position.orders.some(({ isAutoTrade }) => isAutoTrade) ? 'bot' : null,
    isLoading: markIfLoading(rc, position.orderIds),
    timestamp: rc.now,
    inlineSlTp: { showSl: true, showTp: true, slButtonRef: slButton, tpButtonRef: tpButton },
    direction: directionOnScreen(isLong, rc.manager),
    actionsButtonRef: actionsButton,
  });

  if (!isHovered) {
    drawInfoTagFlash(ctx, tagSize, y, flashAlpha);
    drawFlashLine(ctx, flashAlpha, y, rc.chartWidth);
  }

  const tag = recordTag(rc, y, tagSize);
  const executionId = position.orderIds[0] ?? '';
  rc.orderHitboxes.push({
    tag,
    ...hitAreaOfTag(y, tagSize),
    orderId: positionId,
    order: { ...firstOrder, id: positionId, entryPrice: position.avgPrice, quantity: Math.abs(position.netQuantity) },
  });
  rc.actionsButtons.push({ tag, ...hitAreaOfButton(actionsButton), positionId });
  rc.slTpButtonHitboxes.push({ tag, ...slButton, executionId, type: 'stopLoss' }, { tag, ...tpButton, executionId, type: 'takeProfit' });

  drawResultBadges(rc, position, tagSize.width + GAP_AFTER_TAG, y);
};

const renderPosition = (rc: RenderContext, position: GroupedPosition, isHovered: boolean): void => {
  const { ctx, chartWidth, chartHeight } = rc;
  const y = rc.manager.priceToY(position.avgPrice);
  if (isHovered && (y < 0 || y > chartHeight)) return;

  const isLong = position.netQuantity > 0;
  const priceText = formatChartPrice(position.avgPrice);
  const fillColor = positionFillColor(isLong);
  const flashAlpha = highestFlashAlpha(rc, position.orderIds);

  ctx.save();
  setStandardFont(ctx);
  if (isHovered) drawPriceTag({ ctx, priceText, y, x: chartWidth, fillColor, fixedWidth: PRICE_TAG_WIDTH });
  drawHorizontalLine({ ctx, y, chartWidth, color: positionLineColor(isLong) });
  if (rc.showBreakevenLines) renderBreakevenLine(rc, position);
  if (!isHovered) rc.priceTags.push({ priceText, y, fillColor, flashAlpha });
  drawPositionTag({ rc, position, y, isHovered, flashAlpha });
  ctx.restore();
};

export const renderPositions = (rc: RenderContext, positions: GroupedPosition[]): void => {
  for (const position of positions) renderPosition(rc, position, false);
};

export const renderHoveredPosition = (rc: RenderContext, position: GroupedPosition): void => {
  renderPosition(rc, position, true);
};
