
export type DragSide = 'LONG' | 'SHORT';

export const isValidTakeProfit = (
  takeProfit: number,
  entryPrice: number,
  side: DragSide,
): boolean => (side === 'LONG' ? takeProfit > entryPrice : takeProfit < entryPrice);

export const averagePriceOf = (entries: { price: number; quantity: number }[]): number | null => {
  const totalQuantity = entries.reduce((sum, { quantity }) => sum + quantity, 0);
  const totalCost = entries.reduce((sum, { price, quantity }) => sum + price * quantity, 0);
  return totalQuantity > 0 ? totalCost / totalQuantity : null;
};

export const clampStopToTighten = (
  rawPrice: number,
  initialStop: number,
  side: DragSide,
): number => (side === 'LONG' ? Math.max(rawPrice, initialStop) : Math.min(rawPrice, initialStop));

export interface RelatableOrder {
  id: string;
  symbol: string;
  isLong: boolean;
  isActive: boolean;
}

export const findRelatedOrdersForSlTp = <T extends RelatableOrder>(
  orders: T[],
  draggedOrder: T,
): T[] =>
  orders.filter(
    (o) => o.symbol === draggedOrder.symbol && o.isLong === draggedOrder.isLong && o.isActive,
  );
