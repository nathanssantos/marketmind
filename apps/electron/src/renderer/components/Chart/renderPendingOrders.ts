import type { Order } from '@marketmind/types';
import { getOrderId, getOrderPrice, getOrderQuantity, isOrderLong } from '@marketmind/utils';
import { drawPriceTag } from '@renderer/utils/canvas/priceTagUtils';
import { formatChartPrice } from '@renderer/utils/formatters';
import { drawExitAreas, drawExitLevel, drawExitPreview, type ExitLevel } from './exitLevel';
import { drawInfoTag, drawInfoTagFlash, newLeadingButton } from './infoTag';
import { findKlineIndexByTime } from './klineIndexByTime';
import {
  directionOnScreen,
  drawFlashLine,
  drawHorizontalLine,
  isSLInProfitZone,
  positionFillColor,
  positionLineColor,
  setStandardFont,
} from './orderLineDrawing';
import { PRICE_TAG_WIDTH, type ExitType } from './orderLineTypes';
import { hitAreaOfButton, hitAreaOfTag, markIfLoading, recordTag, type RenderContext } from './renderContext';
import { resultPercentAt } from './signedPercent';

const exitLevelOf = (order: Order, type: ExitType): ExitLevel | null => {
  const price = order[type];
  if (!price) return null;
  const isLong = isOrderLong(order);
  const entryPrice = getOrderPrice(order);
  return {
    type,
    price,
    resultPercent: resultPercentAt(price, entryPrice, isLong),
    isInProfit: isSLInProfitZone(isLong, entryPrice, price),
    orderIds: [getOrderId(order)],
  };
};

interface PendingEntryToDraw {
  rc: RenderContext;
  order: Order;
  y: number;
  isHovered: boolean;
}

const drawPendingEntry = ({ rc, order, y, isHovered }: PendingEntryToDraw): void => {
  const { ctx, chartWidth } = rc;
  const isLong = isOrderLong(order);
  const orderId = getOrderId(order);
  const lineColor = positionLineColor(isLong);
  const fillColor = positionFillColor(isLong);
  const priceText = formatChartPrice(getOrderPrice(order));
  const flashAlpha = isHovered ? 0 : rc.getFlashAlpha(orderId);

  ctx.save();
  setStandardFont(ctx);

  if (isHovered) drawPriceTag({ ctx, priceText, y, x: chartWidth, fillColor, fixedWidth: PRICE_TAG_WIDTH });
  else rc.priceTags.push({ priceText, y, fillColor, flashAlpha });

  drawHorizontalLine({ ctx, y, chartWidth, color: lineColor });

  const infoText = `${isLong ? 'L' : 'S'} (${getOrderQuantity(order)})`;
  const closeButton = newLeadingButton();
  const tagSize = drawInfoTag({
    ctx,
    text: infoText,
    y,
    borderColor: lineColor,
    bgColor: rc.infoTagBg,
    textColor: rc.infoTagText,
    hasCloseButton: true,
    closeButtonRef: closeButton,
    icon: order.isAutoTrade ? 'bot' : null,
    isLoading: markIfLoading(rc, [orderId]),
    timestamp: rc.now,
    inlineSlTp: null,
    direction: directionOnScreen(isLong, rc.manager),
  });
  drawInfoTagFlash(ctx, tagSize, y, flashAlpha);

  const tag = recordTag(rc, y, tagSize);
  rc.orderHitboxes.push({ tag, ...hitAreaOfTag(y, tagSize), orderId, order });
  rc.closeButtons.push({ tag, ...hitAreaOfButton(closeButton), orderId });

  ctx.restore();
  drawFlashLine(ctx, flashAlpha, y, chartWidth);
};

const isInsideChart = (y: number, { chartHeight }: RenderContext): boolean => y >= 0 && y <= chartHeight;

export const renderPendingOrders = (rc: RenderContext, pendingOrders: Order[]): void => {
  for (const order of pendingOrders) {
    const entryY = rc.manager.priceToY(getOrderPrice(order));
    if (!isInsideChart(entryY, rc)) continue;

    drawPendingEntry({ rc, order, y: entryY, isHovered: false });

    const stop = exitLevelOf(order, 'stopLoss');
    const target = exitLevelOf(order, 'takeProfit');
    if (rc.showProfitLossAreas && (stop ?? target)) {
      const entryX = rc.manager.indexToX(findKlineIndexByTime(rc.klines, order.time));
      drawExitAreas(rc, { entryY, entryX, stopLoss: stop?.price, takeProfit: target?.price, isStopInProfit: stop?.isInProfit ?? false });
    }
    if (stop) drawExitLevel(rc, stop);
    if (target) drawExitLevel(rc, target);
  }
};

export const renderHoveredPendingOrder = (rc: RenderContext, order: Order): void => {
  const entryY = rc.manager.priceToY(getOrderPrice(order));
  if (!isInsideChart(entryY, rc)) return;

  drawPendingEntry({ rc, order, y: entryY, isHovered: true });

  const stop = exitLevelOf(order, 'stopLoss');
  const target = exitLevelOf(order, 'takeProfit');
  if (stop) drawExitPreview(rc, stop);
  if (target) drawExitPreview(rc, target);
};
