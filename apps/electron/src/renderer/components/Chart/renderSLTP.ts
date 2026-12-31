import { drawExitAreas, drawExitLevel, exitLineColor } from './exitLevel';
import { findKlineIndexByTime } from './klineIndexByTime';
import { netPercentAtPrice } from './netResultAtPrice';
import { drawHorizontalLine } from './orderLineDrawing';
import type { ExitType, GroupedPosition } from './orderLineTypes';
import type { RenderContext } from './renderContext';

const FIRST_REACHED_FROM: Record<ExitType, Record<'long' | 'short', (...prices: number[]) => number>> = {
  stopLoss: { long: Math.max, short: Math.min },
  takeProfit: { long: Math.min, short: Math.max },
};

const firstReachedExitPrice = ({ orders, netQuantity }: GroupedPosition, type: ExitType): number | null => {
  const firstReached = FIRST_REACHED_FROM[type][netQuantity > 0 ? 'long' : 'short'];
  return orders.reduce<number | null>((nearest, order) => {
    const price = order[type];
    if (!price) return nearest;
    return nearest === null ? price : firstReached(nearest, price);
  }, null);
};

const renderConsolidatedExit = (rc: RenderContext, position: GroupedPosition, type: ExitType, price: number): void => {
  const { orders, orderIds } = position;
  const [firstOrder] = orders;
  if (!firstOrder) return;

  const resultPercent = netPercentAtPrice(orders, price);
  const isInProfit = resultPercent >= 0;
  drawHorizontalLine(rc.ctx, rc.manager.priceToY(price), rc.chartWidth, exitLineColor(type, isInProfit));
  const hitArea = drawExitLevel(rc, { type, price, resultPercent, isInProfit, orderIds });
  rc.orderHitboxes.push({
    ...hitArea,
    orderId: orderIds[0] ?? '',
    order: { ...firstOrder, entryPrice: price, [type]: price },
  });
};

export const renderPositionSLTP = (rc: RenderContext, positions: GroupedPosition[]): void => {
  for (const position of positions) {
    const stopLoss = firstReachedExitPrice(position, 'stopLoss');
    const takeProfit = firstReachedExitPrice(position, 'takeProfit');

    if (rc.showProfitLossAreas && (stopLoss ?? takeProfit)) {
      const openingTime = Math.min(...position.orders.map(({ time }) => time));
      drawExitAreas(rc, {
        entryY: rc.manager.priceToY(position.avgPrice),
        entryX: rc.manager.indexToX(findKlineIndexByTime(rc.klines, openingTime)),
        stopLoss,
        takeProfit,
        isStopInProfit: stopLoss !== null && netPercentAtPrice(position.orders, stopLoss) >= 0,
      });
    }

    if (stopLoss) renderConsolidatedExit(rc, position, 'stopLoss', stopLoss);
    if (takeProfit) renderConsolidatedExit(rc, position, 'takeProfit', takeProfit);
  }
};
