import { calculateLiquidationPrice } from '@marketmind/types';
import { formatChartPrice } from '@renderer/utils/formatters';
import { ORDER_LINE_COLORS } from '@shared/constants';
import { drawInfoTag } from './infoTag';
import { directionOnScreen, drawHorizontalLine, setStandardFont } from './orderLineDrawing';
import type { GroupedPosition } from './orderLineTypes';
import type { RenderContext } from './renderContext';

const LINE_WIDTH = 1.5;
const LINE_DASH = [4, 3];

const liquidationPriceOf = ({ liquidationPrice, avgPrice, netQuantity, leverage }: GroupedPosition): number =>
  liquidationPrice ?? calculateLiquidationPrice({
    entryPrice: avgPrice,
    quantity: Math.abs(netQuantity),
    leverage,
    side: netQuantity > 0 ? 'LONG' : 'SHORT',
  });

export const renderLiquidationLines = (rc: RenderContext, positions: GroupedPosition[]): void => {
  const { ctx, manager, chartWidth, chartHeight } = rc;

  for (const position of positions) {
    if (position.leverage <= 1) continue;
    const price = liquidationPriceOf(position);
    if (price <= 0) continue;
    const y = manager.priceToY(price);
    if (y < 0 || y > chartHeight) continue;

    ctx.save();
    drawHorizontalLine(ctx, y, chartWidth, ORDER_LINE_COLORS.LIQUIDATION_LINE, LINE_WIDTH, LINE_DASH);
    setStandardFont(ctx);
    const direction = directionOnScreen(position.netQuantity > 0, manager);
    drawInfoTag(ctx, 'LIQ', y, ORDER_LINE_COLORS.LIQUIDATION_FILL, rc.infoTagBg, rc.infoTagText, false, null, null, false, 0, null, direction);
    rc.priceTags.push({ priceText: formatChartPrice(price), y, fillColor: ORDER_LINE_COLORS.LIQUIDATION_FILL });
    ctx.restore();
  }
};
