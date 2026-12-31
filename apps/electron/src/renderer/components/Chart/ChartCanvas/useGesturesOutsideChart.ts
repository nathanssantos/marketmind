import { useEffect } from 'react';
import { useLatestRef } from '@renderer/hooks/useLatestRef';
import {
  LEFT_BUTTON_HELD,
  LEFT_MOUSE_BUTTON,
  type DrawingGestures,
  type OrderDragGestures,
  type ScreenPoint,
} from './chartInteractionTypes';

export const useOrderDragOutsideChart = (
  orderDragHandler: OrderDragGestures,
  canvasRef: React.RefObject<HTMLCanvasElement | null>,
): void => {
  const { isDragging, cancelDrag } = orderDragHandler;

  useEffect(() => {
    if (!isDragging) return;
    window.addEventListener('blur', cancelDrag);
    return () => window.removeEventListener('blur', cancelDrag);
  }, [isDragging, cancelDrag]);

  useEffect(() => {
    if (!orderDragHandler.isDragging) return;
    const isOutsideTheChart = (event: MouseEvent): boolean => event.target !== canvasRef.current;
    const followOutside = (event: MouseEvent): void => {
      if (!canvasRef.current || !isOutsideTheChart(event)) return;
      if (event.buttons & LEFT_BUTTON_HELD) orderDragHandler.handleMouseMove(event.clientY - canvasRef.current.getBoundingClientRect().top);
      else orderDragHandler.cancelDrag();
    };
    const releaseOutside = (event: MouseEvent): void => {
      if (isOutsideTheChart(event) && event.button === LEFT_MOUSE_BUTTON) orderDragHandler.handleMouseUp();
    };
    window.addEventListener('mousemove', followOutside);
    window.addEventListener('mouseup', releaseOutside);
    return () => {
      window.removeEventListener('mousemove', followOutside);
      window.removeEventListener('mouseup', releaseOutside);
    };
  }, [orderDragHandler, canvasRef]);
};

export const releaseDrawing = (drawingInteraction: DrawingGestures, cursor: ScreenPoint | null): void => {
  if (cursor) drawingInteraction.handleMouseUp(cursor.x, cursor.y);
  else drawingInteraction.cancelInteraction();
};

export const useDrawingReleaseOutsideChart = (
  drawingInteraction: DrawingGestures | undefined,
  mousePositionRef: React.RefObject<ScreenPoint | null>,
): void => {
  const drawingInteractionRef = useLatestRef(drawingInteraction);

  useEffect(() => {
    const onWindowMouseUp = (): void => {
      const interaction = drawingInteractionRef.current;
      if (interaction?.isDrawing()) releaseDrawing(interaction, mousePositionRef.current);
    };
    window.addEventListener('mouseup', onWindowMouseUp);
    return () => window.removeEventListener('mouseup', onWindowMouseUp);
  }, [drawingInteractionRef, mousePositionRef]);
};
