import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { RefObject } from 'react';
import { useEffect } from 'react';
import { timeScaleTopOf } from '../chartScaleEdges';
import type { OrderPreview, ScreenPoint } from './chartInteractionTypes';

interface UseEntryPreviewKeysProps {
  manager: CanvasManager | null;
  shiftPressed: boolean;
  altPressed: boolean;
  mousePositionRef: RefObject<ScreenPoint | null>;
  orderPreviewRef: RefObject<OrderPreview | null>;
}

export const useEntryPreviewKeys = ({ manager, shiftPressed, altPressed, mousePositionRef, orderPreviewRef }: UseEntryPreviewKeysProps): void => {
  useEffect(() => {
    if (!shiftPressed && !altPressed) {
      orderPreviewRef.current = null;
      manager?.markDirty('overlays');
      return;
    }
    const cursor = mousePositionRef.current;
    const dimensions = manager?.getDimensions();
    if (!cursor || !manager || !dimensions || cursor.y >= timeScaleTopOf(dimensions)) return;
    orderPreviewRef.current = { price: manager.yToPrice(cursor.y), type: shiftPressed ? 'long' : 'short' };
    manager.markDirty('overlays');
  }, [shiftPressed, altPressed, manager, mousePositionRef, orderPreviewRef]);
};
