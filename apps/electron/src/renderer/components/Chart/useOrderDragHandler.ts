import type { Order } from '@marketmind/types';
import type { DirtyFlags } from '@renderer/utils/canvas/CanvasManager';
import { getOrderId, getOrderPrice, getOrderQuantity, isOrderActive, isOrderLong, isOrderPending } from '@shared/utils';
import type { RefObject } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { averagePriceOf, clampStopToTighten, findRelatedOrdersForSlTp, isValidTakeProfit, type DragSide } from './orderDragValidators';

export interface RefusedTarget {
  entryPrice: number;
  side: DragSide;
}

interface OrderDragConfig {
  orders: Order[];
  updateOrder: (id: string, updates: Partial<Order>) => void;
  priceToY: (price: number) => number;
  yToPrice: (y: number) => number;
  getPriceAreaHeight?: () => number | undefined;
  onTargetRefused?: (refused: RefusedTarget) => void;
  enabled: boolean;
  slDragEnabled?: boolean;
  tpDragEnabled?: boolean;
  slTightenOnly?: boolean;
  getOrderAtPosition: (x: number, y: number) => Order | null;
  markDirty?: (layer: keyof DirtyFlags) => void;
  draggedOrderIdRef?: RefObject<string | null>;
}

export const DRAG_THRESHOLD_PX = 4;

export type DragType = 'entry' | 'stopLoss' | 'takeProfit';

interface Grab {
  linePrice: number;
  lineY: number;
  cursorY: number;
}

export const useOrderDragHandler = (config: OrderDragConfig) => {
  const [draggedOrder, setDraggedOrder] = useState<Order | null>(null);
  const [dragType, setDragType] = useState<DragType | null>(null);
  const previewPriceRef = useRef<number | null>(null);
  const grabRef = useRef<Grab | null>(null);
  const rafRef = useRef<number | null>(null);
  const draggedOrderIdRef = config.draggedOrderIdRef ?? { current: null };

  const grabLine = (linePrice: number, cursorY: number): void => {
    grabRef.current = { linePrice, lineY: config.priceToY(linePrice), cursorY };
    previewPriceRef.current = linePrice;
  };

  const releaseLine = (): void => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    draggedOrderIdRef.current = null;
    setDraggedOrder(null);
    setDragType(null);
    previewPriceRef.current = null;
    grabRef.current = null;
    config.markDirty?.('overlays');
  };

  const priceOfLineAt = (cursorY: number, { linePrice, lineY, cursorY: grabbedAt }: Grab): number => {
    const distance = cursorY - grabbedAt;
    if (!draggedOrder || Math.abs(distance) < DRAG_THRESHOLD_PX) return linePrice;
    const lowestY = config.getPriceAreaHeight?.() ?? Infinity;
    const price = config.yToPrice(Math.min(Math.max(lineY + distance, 0), lowestY));
    if (dragType !== 'stopLoss' || !config.slTightenOnly) return price;
    return clampStopToTighten(price, linePrice, isOrderLong(draggedOrder) ? 'LONG' : 'SHORT');
  };

  const entriesOfPosition = (order: Order): Order[] => {
    const relatableOf = (candidate: Order) => ({
      id: getOrderId(candidate),
      symbol: candidate.symbol,
      isLong: isOrderLong(candidate),
      isActive: isOrderActive(candidate),
    });
    const relatedIds = new Set(findRelatedOrdersForSlTp(config.orders.map(relatableOf), relatableOf(order)).map(({ id }) => id));
    return config.orders.filter((candidate) => relatedIds.has(getOrderId(candidate)));
  };

  const positionEntryPriceOf = (order: Order): number =>
    averagePriceOf(entriesOfPosition(order).map((entry) => ({ price: getOrderPrice(entry), quantity: getOrderQuantity(entry) }))) ?? getOrderPrice(order);

  const handleSLTPMouseDown = useCallback(
    (
      _x: number,
      y: number,
      sltpInfo: { orderId: string; type: 'stopLoss' | 'takeProfit'; price: number }
    ): boolean => {
      if (!config.enabled) return false;
      // Consume click even when disabled — prevents fallthrough to entry drag
      if (sltpInfo.type === 'stopLoss' && config.slDragEnabled === false) return true;
      if (sltpInfo.type === 'takeProfit' && config.tpDragEnabled === false) return true;

      const order = config.orders.find((o) => getOrderId(o) === sltpInfo.orderId);
      if (!order) return false;
      if (!isOrderActive(order)) return true;

      draggedOrderIdRef.current = getOrderId(order);
      setDraggedOrder(order);
      setDragType(sltpInfo.type);
      grabLine(sltpInfo.price, y);
      config.markDirty?.('overlays');
      return true;
    },
    [config]
  );

  const handleMouseDown = useCallback(
    (x: number, y: number): boolean => {
      if (!config.enabled) return false;

      const order = config.getOrderAtPosition(x, y);
      if (!order) return false;

      if (isOrderPending(order)) {
        draggedOrderIdRef.current = getOrderId(order);
        setDraggedOrder(order);
        setDragType('entry');
        grabLine(getOrderPrice(order), y);
        config.markDirty?.('overlays');
        return true;
      }

      return false;
    },
    [config]
  );

  const handleMouseMove = useCallback(
    (y: number): void => {
      if (!grabRef.current) return;
      previewPriceRef.current = priceOfLineAt(y, grabRef.current);

      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        config.markDirty?.('overlays');
      });
    },
    [draggedOrder, dragType, config]
  );

  const handleMouseUp = useCallback((): void => {
    const newPrice = previewPriceRef.current;
    const linePrice = grabRef.current?.linePrice;
    releaseLine();

    if (!draggedOrder || !dragType || !newPrice || newPrice === linePrice) return;

    if (dragType === 'entry') {
      config.updateOrder(getOrderId(draggedOrder), { entryPrice: newPrice });
      return;
    }

    const side = isOrderLong(draggedOrder) ? 'LONG' : 'SHORT';
    const entryPrice = positionEntryPriceOf(draggedOrder);
    if (dragType === 'takeProfit' && !isValidTakeProfit(newPrice, entryPrice, side)) {
      config.onTargetRefused?.({ entryPrice, side });
      return;
    }

    entriesOfPosition(draggedOrder).forEach((entry) => {
      config.updateOrder(getOrderId(entry), { [dragType]: newPrice });
    });
  }, [draggedOrder, dragType, config]);

  const cancelDrag = useCallback(releaseLine, [config]);

  useEffect(() => {
    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  return {
    handleMouseDown,
    handleSLTPMouseDown,
    handleMouseMove,
    handleMouseUp,
    cancelDrag,
    isDragging: !!draggedOrder,
    draggedOrder,
    dragType,
    previewPrice: previewPriceRef.current,
    getPreviewPrice: () => previewPriceRef.current,
    getPositionEntryPrice: () => (draggedOrder ? positionEntryPriceOf(draggedOrder) : null),
  };
};
