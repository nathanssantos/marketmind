import { formatChartPrice } from '@renderer/utils/formatters';
import { ORDER_LINE_COLORS } from '@shared/constants';
import { drawInfoTag, drawInfoTagFlash, newLeadingButton } from './infoTag';
import { drawFlashLine, drawHorizontalLine, drawProfitLossArea, setStandardFont } from './orderLineDrawing';
import type { ExitType, PartOfTag, ScreenBox } from './orderLineTypes';
import { hitAreaOfButton, hitAreaOfTag, highestFlashAlpha, markIfLoading, recordTag, type RenderContext } from './renderContext';
import { formatSignedPercent } from './signedPercent';

const EXIT_NAMES: Record<ExitType, { label: string; flashKey: string }> = {
  stopLoss: { label: 'SL', flashKey: '-sl' },
  takeProfit: { label: 'TP', flashKey: '-tp' },
};

export interface ExitLevel {
  type: ExitType;
  price: number;
  resultPercent: number;
  isInProfit: boolean;
  orderIds: string[];
}

export const exitLineColor = (type: ExitType, isInProfit: boolean): string => {
  if (type === 'takeProfit') return ORDER_LINE_COLORS.TP_LINE;
  return isInProfit ? ORDER_LINE_COLORS.SL_PROFIT_LINE : ORDER_LINE_COLORS.SL_LOSS_LINE;
};

const exitFillColor = (type: ExitType, isInProfit: boolean): string => {
  if (type === 'takeProfit') return ORDER_LINE_COLORS.TP_FILL;
  return isInProfit ? ORDER_LINE_COLORS.SL_PROFIT_FILL : ORDER_LINE_COLORS.SL_LOSS_FILL;
};

const exitLabel = (type: ExitType, resultPercent: number): string =>
  `${EXIT_NAMES[type].label} (${formatSignedPercent(resultPercent)})`;

export const drawExitPreview = (rc: RenderContext, { type, price, resultPercent, isInProfit }: ExitLevel): void => {
  const { ctx } = rc;
  const y = rc.manager.priceToY(price);

  ctx.save();
  drawHorizontalLine({ ctx, y, chartWidth: rc.chartWidth, color: exitLineColor(type, isInProfit) });
  setStandardFont(ctx);
  const tagSize = drawInfoTag({
    ctx,
    text: exitLabel(type, resultPercent),
    y,
    borderColor: exitFillColor(type, isInProfit),
    bgColor: rc.infoTagBg,
    textColor: rc.infoTagText,
    hasCloseButton: true,
    closeButtonRef: null,
  });
  recordTag(rc, y, tagSize);
  ctx.restore();
};

export const drawExitLevel = (rc: RenderContext, level: ExitLevel): PartOfTag<ScreenBox> => {
  const { ctx, chartWidth } = rc;
  const { type, price, resultPercent, isInProfit, orderIds } = level;
  const y = rc.manager.priceToY(price);
  const fillColor = exitFillColor(type, isInProfit);

  ctx.save();
  drawHorizontalLine({ ctx, y, chartWidth, color: exitLineColor(type, isInProfit) });
  setStandardFont(ctx);

  const flashAlpha = highestFlashAlpha(rc, orderIds, EXIT_NAMES[type].flashKey);
  rc.priceTags.push({ priceText: formatChartPrice(price), y, fillColor, flashAlpha });

  const closeButton = newLeadingButton();
  const isLoading = markIfLoading(rc, orderIds);
  const tagSize = drawInfoTag({
    ctx,
    text: exitLabel(type, resultPercent),
    y,
    borderColor: fillColor,
    bgColor: rc.infoTagBg,
    textColor: rc.infoTagText,
    hasCloseButton: true,
    closeButtonRef: closeButton,
    icon: null,
    isLoading,
    timestamp: rc.now,
  });
  drawInfoTagFlash(ctx, tagSize, y, flashAlpha);
  const tag = recordTag(rc, y, tagSize);

  for (const orderId of orderIds) rc.sltpHitboxes.push({ tag, ...hitAreaOfTag(y, tagSize), orderId, type, price });
  rc.sltpCloseButtons.push({ tag, ...hitAreaOfButton(closeButton), orderIds, type });

  ctx.restore();
  drawFlashLine(ctx, flashAlpha, y, chartWidth);
  return { tag, ...hitAreaOfTag(y, tagSize) };
};

interface ExitAreas {
  entryY: number;
  entryX: number;
  stopLoss: number | null | undefined;
  takeProfit: number | null | undefined;
  isStopInProfit: boolean;
}

export const drawExitAreas = (rc: RenderContext, { entryY, entryX, stopLoss, takeProfit, isStopInProfit }: ExitAreas): void => {
  const { ctx, manager, chartWidth } = rc;
  if (stopLoss) drawProfitLossArea({ ctx, y1: entryY, y2: manager.priceToY(stopLoss), chartWidth, isProfit: isStopInProfit, startX: entryX });
  if (takeProfit) drawProfitLossArea({ ctx, y1: entryY, y2: manager.priceToY(takeProfit), chartWidth, isProfit: true, startX: entryX });
};
