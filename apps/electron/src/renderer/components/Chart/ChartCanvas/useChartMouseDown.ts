import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { ChartAppearanceConfig } from '@shared/types/chartAppearance';
import { useCallback } from 'react';
import { priceScaleLeftOf, timeScaleTopOf } from '../chartScaleEdges';
import type { PositionActionsAnchor } from '../orderLineHitTest';
import {
  RIGHT_MOUSE_BUTTON,
  type DrawingGestures,
  type EntrySide,
  type GridGestures,
  type OrderDragGestures,
  type OrderLineHits,
} from './chartInteractionTypes';

type CanvasMouseEvent = React.MouseEvent<HTMLCanvasElement>;

export interface UseChartMouseDownProps extends Omit<OrderLineHits, 'getHoveredOrder'> {
  manager: CanvasManager | null;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  advancedConfig?: ChartAppearanceConfig;
  setOrderToClose: (orderId: string | null) => void;
  getClickedPositionActions?: (x: number, y: number) => PositionActionsAnchor | null;
  onPositionActions?: (anchor: PositionActionsAnchor) => void;
  onUseInTicket?: (drawingId: string) => void;
  onLongEntry?: (price: number) => void;
  onShortEntry?: (price: number) => void;
  orderDragHandler: OrderDragGestures;
  gridInteraction?: GridGestures;
  drawingInteraction?: DrawingGestures;
  entrySideOf: (event: CanvasMouseEvent) => EntrySide | null;
  handleMouseDown: (event: CanvasMouseEvent) => void;
}

const keepFromOtherHandlers = (event: CanvasMouseEvent): void => {
  event.preventDefault();
  event.stopPropagation();
};

export const useChartMouseDown = ({
  manager,
  canvasRef,
  advancedConfig,
  setOrderToClose,
  getClickedOrderId,
  getClickedPositionActions,
  onPositionActions,
  getClickedTicketButton,
  onUseInTicket,
  getSLTPAtPosition,
  onLongEntry,
  onShortEntry,
  orderDragHandler,
  gridInteraction,
  drawingInteraction,
  entrySideOf,
  handleMouseDown,
}: UseChartMouseDownProps): ((event: CanvasMouseEvent) => void) => {
  const pressPositionActions = useCallback((x: number, y: number): boolean => {
    const anchor = onPositionActions && getClickedPositionActions?.(x, y);
    if (!anchor) return false;
    onPositionActions(anchor);
    return true;
  }, [getClickedPositionActions, onPositionActions]);

  const pressTicketButton = useCallback((x: number, y: number): boolean => {
    const button = onUseInTicket && getClickedTicketButton?.(x, y);
    if (!button) return false;
    onUseInTicket(button.drawingId);
    return true;
  }, [getClickedTicketButton, onUseInTicket]);

  const grabExitLine = useCallback((x: number, y: number): boolean => {
    const exit = getSLTPAtPosition(x, y);
    return exit !== null && orderDragHandler.handleSLTPMouseDown(x, y, exit);
  }, [getSLTPAtPosition, orderDragHandler]);

  const placeEntryAt = useCallback((x: number, y: number, side: EntrySide): boolean => {
    const dimensions = manager?.getDimensions();
    if (!manager || !dimensions) return false;
    if (x >= priceScaleLeftOf(dimensions, advancedConfig) || y >= timeScaleTopOf(dimensions)) return false;
    const price = manager.yToPrice(y);
    if (side === 'long') onLongEntry?.(price);
    else onShortEntry?.(price);
    manager.markDirty('overlays');
    return true;
  }, [manager, advancedConfig, onLongEntry, onShortEntry]);

  const startOwnGesture = useCallback((x: number, y: number, entrySide: EntrySide | null): boolean => {
    if (!entrySide && orderDragHandler.handleMouseDown(x, y)) return true;
    if (gridInteraction?.handleMouseDown(x, y)) return true;
    return drawingInteraction?.handleMouseDown(x, y) ?? false;
  }, [orderDragHandler, gridInteraction, drawingInteraction]);

  return useCallback((event: CanvasMouseEvent): void => {
    if (!manager || !canvasRef.current) return;
    if (event.button === RIGHT_MOUSE_BUTTON || orderDragHandler.isDragging) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    if (pressPositionActions(x, y) || pressTicketButton(x, y)) {
      keepFromOtherHandlers(event);
      return;
    }

    const clickedOrderId = getClickedOrderId(x, y);
    if (clickedOrderId) {
      setOrderToClose(clickedOrderId);
      return;
    }

    if (grabExitLine(x, y)) {
      keepFromOtherHandlers(event);
      return;
    }

    const entrySide = entrySideOf(event);
    if (entrySide && placeEntryAt(x, y, entrySide)) {
      event.preventDefault();
      return;
    }

    if (startOwnGesture(x, y, entrySide)) {
      keepFromOtherHandlers(event);
      return;
    }

    handleMouseDown(event);
  }, [
    manager, canvasRef, orderDragHandler, getClickedOrderId, setOrderToClose, entrySideOf, handleMouseDown,
    pressPositionActions, pressTicketButton, grabExitLine, placeEntryAt, startOwnGesture,
  ]);
};
