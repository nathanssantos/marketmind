import type { Order } from '@marketmind/types';
import type { DirtyFlags } from '@renderer/utils/canvas/CanvasManager';
import { getOrderId, getOrderPrice, getOrderQuantity, isOrderActive, isOrderLong, isOrderPending } from '@marketmind/utils';
import type { RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { GrabbedExit } from './orderLineHitTest';
import type { ExitType } from './orderLineTypes';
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

type DragType = 'entry' | ExitType;

interface Grab {
  linePrice: number;
  lineY: number;
  cursorY: number;
}

export interface OrderDragHandler {
  handleMouseDown: (x: number, y: number) => boolean;
  handleSLTPMouseDown: (x: number, y: number, exit: GrabbedExit) => boolean;
  handleMouseMove: (y: number) => void;
  handleMouseUp: () => void;
  cancelDrag: () => void;
  isDragging: boolean;
  draggedOrder: Order | null;
  dragType: DragType | null;
  previewPrice: number | null;
  getPreviewPrice: () => number | null;
  getPositionEntries: () => Order[];
}

export const useOrderDragHandler = (config: OrderDragConfig): OrderDragHandler => {
  const [draggedOrder, setDraggedOrder] = useState<Order | null>(null);
  const [dragType, setDragType] = useState<DragType | null>(null);
  const previewPriceRef = useRef<number | null>(null);
  const grabRef = useRef<Grab | null>(null);
  const rafRef = useRef<number | null>(null);
  const ownDraggedOrderIdRef = useRef<string | null>(null);
  const draggedOrderIdRef = config.draggedOrderIdRef ?? ownDraggedOrderIdRef;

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

  const startDrag = (order: Order, type: DragType, linePrice: number, cursorY: number): void => {
    draggedOrderIdRef.current = getOrderId(order);
    setDraggedOrder(order);
    setDragType(type);
    grabLine(linePrice, cursorY);
    config.markDirty?.('overlays');
  };

  const handleSLTPMouseDown = (_x: number, y: number, exit: GrabbedExit): boolean => {
    if (!config.enabled) return false;
    const isDragEnabled = exit.type === 'stopLoss' ? config.slDragEnabled : config.tpDragEnabled;
    if (isDragEnabled === false) return true;

    const order = config.orders.find((candidate) => getOrderId(candidate) === exit.orderId);
    if (!order) return false;
    if (isOrderActive(order)) startDrag(order, exit.type, exit.price, y);
    return true;
  };

  const handleMouseDown = (x: number, y: number): boolean => {
    if (!config.enabled) return false;
    const order = config.getOrderAtPosition(x, y);
    if (!order || !isOrderPending(order)) return false;
    startDrag(order, 'entry', getOrderPrice(order), y);
    return true;
  };

  const handleMouseMove = (y: number): void => {
    if (!grabRef.current) return;
    previewPriceRef.current = priceOfLineAt(y, grabRef.current);

    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      config.markDirty?.('overlays');
    });
  };

  const moveExit = (order: Order, type: ExitType, newPrice: number): void => {
    const side = isOrderLong(order) ? 'LONG' : 'SHORT';
    const entryPrice = positionEntryPriceOf(order);
    if (type === 'takeProfit' && !isValidTakeProfit(newPrice, entryPrice, side)) {
      config.onTargetRefused?.({ entryPrice, side });
      return;
    }
    for (const entry of entriesOfPosition(order)) config.updateOrder(getOrderId(entry), { [type]: newPrice });
  };

  const handleMouseUp = (): void => {
    const newPrice = previewPriceRef.current;
    const linePrice = grabRef.current?.linePrice;
    releaseLine();

    if (!draggedOrder || !dragType || !newPrice || newPrice === linePrice) return;
    if (dragType === 'entry') config.updateOrder(getOrderId(draggedOrder), { entryPrice: newPrice });
    else moveExit(draggedOrder, dragType, newPrice);
  };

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
    cancelDrag: releaseLine,
    isDragging: draggedOrder !== null,
    draggedOrder,
    dragType,
    previewPrice: previewPriceRef.current,
    getPreviewPrice: () => previewPriceRef.current,
    getPositionEntries: () => (draggedOrder ? entriesOfPosition(draggedOrder) : []),
  };
};
