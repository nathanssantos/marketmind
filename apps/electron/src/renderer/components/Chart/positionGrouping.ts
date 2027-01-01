import { getOrderId, getOrderPrice, getOrderQuantity, isOrderLong } from '@marketmind/utils';
import type { ExecutionOrder, GroupedPosition } from './orderLineTypes';

const averagePriceAfterAdding = (position: GroupedPosition, entryPrice: number, signedQuantity: number): number => {
  const invested = Math.abs(position.avgPrice * position.netQuantity) + Math.abs(entryPrice * signedQuantity);
  return invested / Math.abs(position.netQuantity + signedQuantity || 1);
};

export const groupActivePositions = (activeOrders: ExecutionOrder[], currentPrice: number): GroupedPosition[] => {
  const positionsByKey = new Map<string, GroupedPosition>();

  for (const order of activeOrders) {
    const isLong = isOrderLong(order);
    const key = `${order.symbol}-${isLong ? 'LONG' : 'SHORT'}`;
    const entryPrice = getOrderPrice(order);
    const quantity = getOrderQuantity(order);
    const signedQuantity = isLong ? quantity : -quantity;
    const pnl = isLong ? (currentPrice - entryPrice) * quantity : (entryPrice - currentPrice) * quantity;

    const position = positionsByKey.get(key);
    if (position) {
      position.avgPrice = averagePriceAfterAdding(position, entryPrice, signedQuantity);
      position.netQuantity += signedQuantity;
      position.totalPnL += pnl;
      position.orderIds.push(getOrderId(order));
      position.orders.push(order);
      continue;
    }

    positionsByKey.set(key, {
      symbol: order.symbol,
      netQuantity: signedQuantity,
      avgPrice: entryPrice,
      orderIds: [getOrderId(order)],
      orders: [order],
      totalPnL: pnl,
      leverage: order.leverage ?? 1,
      liquidationPrice: order.liquidationPrice,
      breakevenPrice: order.breakevenPrice,
    });
  }

  return [...positionsByKey.values()];
};
