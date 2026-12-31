import type { TradingSetup } from '@marketmind/types';
import { formatChartPrice } from '@renderer/utils/formatters';
import { ORDER_LINE_COLORS } from '@shared/constants';
import { drawExitAreas, exitLabel } from './exitLevel';
import { drawInfoTag } from './infoTag';
import { directionOnScreen, drawHorizontalLine, isSLInProfitZone, setStandardFont } from './orderLineDrawing';
import type { RenderContext } from './renderContext';
import { resultPercentAt } from './signedPercent';

const PERCENT_DECIMALS = 2;

const entryPriceOf = ({ entryOrderType, limitEntryPrice, entryPrice }: TradingSetup): number =>
  entryOrderType === 'LIMIT' && limitEntryPrice ? limitEntryPrice : entryPrice;

const drawSetupExit = (rc: RenderContext, price: number, label: string, lineColor: string, tagColor: string): void => {
  const y = rc.manager.priceToY(price);
  drawHorizontalLine(rc.ctx, y, rc.chartWidth, lineColor);
  rc.priceTags.push({ priceText: formatChartPrice(price), y, fillColor: tagColor });
  drawInfoTag(rc.ctx, label, y, tagColor, rc.infoTagBg, rc.infoTagText);
};

const renderPendingSetup = (rc: RenderContext, setup: TradingSetup): void => {
  const { ctx, manager, chartWidth, chartHeight } = rc;
  const { stopLoss, takeProfit } = setup;
  const entryPrice = entryPriceOf(setup);
  const entryY = manager.priceToY(entryPrice);
  if (entryY < 0 || entryY > chartHeight) return;

  const isLong = setup.direction === 'LONG';
  const isStopInProfit = stopLoss ? isSLInProfitZone(isLong, entryPrice, stopLoss) : false;

  if (rc.showProfitLossAreas) {
    drawExitAreas(rc, { entryY, entryX: manager.indexToX(setup.klineIndex), stopLoss, takeProfit, isStopInProfit });
  }

  ctx.save();
  setStandardFont(ctx);

  const lineColor = isLong ? ORDER_LINE_COLORS.PENDING_LONG_LINE : ORDER_LINE_COLORS.PENDING_SHORT_LINE;
  const fillColor = isLong ? ORDER_LINE_COLORS.PENDING_LONG_FILL : ORDER_LINE_COLORS.PENDING_SHORT_FILL;
  rc.priceTags.push({ priceText: formatChartPrice(entryPrice), y: entryY, fillColor });
  drawHorizontalLine(ctx, entryY, chartWidth, lineColor);

  const infoText = `${setup.label ?? setup.type} (${setup.entryOrderType === 'LIMIT' ? 'LIMIT' : 'MKT'})`;
  const direction = directionOnScreen(isLong, manager);
  drawInfoTag(ctx, infoText, entryY, lineColor, rc.infoTagBg, rc.infoTagText, false, null, 'bot', false, 0, null, direction);

  if (stopLoss) {
    const label = `SL (${resultPercentAt(stopLoss, entryPrice, isLong).toFixed(PERCENT_DECIMALS)}%)`;
    const stopLineColor = isStopInProfit ? ORDER_LINE_COLORS.SETUP_PROFIT_LINE : ORDER_LINE_COLORS.SETUP_LOSS_LINE;
    const stopTagColor = isStopInProfit ? ORDER_LINE_COLORS.SL_PROFIT_LINE : ORDER_LINE_COLORS.SL_LOSS_LINE;
    drawSetupExit(rc, stopLoss, label, stopLineColor, stopTagColor);
  }
  if (takeProfit) {
    const label = exitLabel('takeProfit', resultPercentAt(takeProfit, entryPrice, isLong));
    drawSetupExit(rc, takeProfit, label, ORDER_LINE_COLORS.SETUP_PROFIT_LINE, ORDER_LINE_COLORS.TP_FILL);
  }

  ctx.restore();
};

export const renderPendingSetups = (rc: RenderContext, pendingSetups: TradingSetup[]): void => {
  for (const setup of pendingSetups) {
    if (setup.visible) renderPendingSetup(rc, setup);
  }
};
