import { useCallback } from 'react';
import { LEFT_MOUSE_BUTTON, type EntrySide } from './chartInteractionTypes';
import { useChartMouseDown, type UseChartMouseDownProps } from './useChartMouseDown';
import { useChartMouseMove, type UseChartMouseMoveProps } from './useChartMouseMove';
import { releaseDrawing, useDrawingReleaseOutsideChart, useOrderDragOutsideChart } from './useGesturesOutsideChart';

type CanvasMouseEvent = React.MouseEvent<HTMLCanvasElement>;

export interface UseChartInteractionProps
  extends Omit<UseChartMouseMoveProps, 'entrySideOf'>, Omit<UseChartMouseDownProps, 'entrySideOf'> {
  shiftPressed: boolean;
  altPressed: boolean;
  handleMouseUp: () => void;
  handleMouseLeave: () => void;
}

export interface UseChartInteractionResult {
  handleCanvasMouseMove: (event: CanvasMouseEvent) => void;
  handleCanvasMouseDown: (event: CanvasMouseEvent) => void;
  handleCanvasMouseUp: (event: CanvasMouseEvent) => void;
  handleCanvasMouseLeave: () => void;
}

export const useChartInteraction = ({
  shiftPressed,
  altPressed,
  handleMouseUp,
  handleMouseLeave,
  ...pointer
}: UseChartInteractionProps): UseChartInteractionResult => {
  const {
    manager,
    canvasRef,
    mousePositionRef,
    orderPreviewRef,
    hoveredOrderIdRef,
    setHoveredKline,
    orderDragHandler,
    gridInteraction,
    drawingInteraction,
  } = pointer;

  const entrySideOf = useCallback((event: CanvasMouseEvent): EntrySide | null => {
    if (shiftPressed && event.shiftKey) return 'long';
    if (altPressed && event.altKey) return 'short';
    return null;
  }, [shiftPressed, altPressed]);

  const handleCanvasMouseMove = useChartMouseMove({ ...pointer, entrySideOf });
  const handleCanvasMouseDown = useChartMouseDown({ ...pointer, entrySideOf });

  const handleCanvasMouseLeave = useCallback((): void => {
    handleMouseLeave();
    gridInteraction?.cancelGrid();
    drawingInteraction?.cancelInteraction();
    mousePositionRef.current = null;
    orderPreviewRef.current = null;
    hoveredOrderIdRef.current = null;
    setHoveredKline(null);
    manager?.markDirty('overlays');
  }, [handleMouseLeave, gridInteraction, drawingInteraction, mousePositionRef, orderPreviewRef, hoveredOrderIdRef, setHoveredKline, manager]);

  const handleCanvasMouseUp = useCallback((event: CanvasMouseEvent): void => {
    if (orderDragHandler.isDragging) {
      if (event.button === LEFT_MOUSE_BUTTON) orderDragHandler.handleMouseUp();
      return;
    }
    if (gridInteraction?.isDrawing()) {
      gridInteraction.handleMouseUp();
      return;
    }
    if (drawingInteraction?.isDrawing()) releaseDrawing(drawingInteraction, mousePositionRef.current);
    handleMouseUp();
  }, [orderDragHandler, gridInteraction, drawingInteraction, mousePositionRef, handleMouseUp]);

  useOrderDragOutsideChart(orderDragHandler, canvasRef);
  useDrawingReleaseOutsideChart(drawingInteraction, mousePositionRef);

  return { handleCanvasMouseMove, handleCanvasMouseDown, handleCanvasMouseUp, handleCanvasMouseLeave };
};
