import { useDrawingStore } from '@renderer/store/drawingStore';
import { useGridOrderStore } from '@renderer/store/gridOrderStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import type { RefObject } from 'react';
import type { DrawingGestures, OrderPreview } from './chartInteractionTypes';

interface ChartTools {
  manager: CanvasManager | null;
  orderPreviewRef: RefObject<OrderPreview | null>;
  drawingInteractionRef: RefObject<DrawingGestures | null>;
}

const leaveEntryPreview = ({ manager, orderPreviewRef }: ChartTools): void => {
  if (orderPreviewRef.current === null) return;
  orderPreviewRef.current = null;
  manager?.markDirty('overlays');
};

const leaveGridMode = ({ manager }: ChartTools): void => {
  const { isGridModeActive, resetDrawing, setGridModeActive } = useGridOrderStore.getState();
  if (!isGridModeActive) return;
  resetDrawing();
  setGridModeActive(false);
  manager?.markDirty('overlays');
};

const leaveDrawing = ({ manager, drawingInteractionRef }: ChartTools): void => {
  const drawingInteraction = drawingInteractionRef.current;
  if (drawingInteraction?.isDrawing()) {
    drawingInteraction.cancelInteraction({ revert: true });
    manager?.markDirty('overlays');
    return;
  }
  const { activeTool, selectedDrawingId, setActiveTool, selectDrawing } = useDrawingStore.getState();
  if (activeTool) setActiveTool(null);
  if (!selectedDrawingId) return;
  selectDrawing(null);
  manager?.markDirty('overlays');
};

export const leaveChartTools = (tools: ChartTools): void => {
  leaveEntryPreview(tools);
  leaveGridMode(tools);
  leaveDrawing(tools);
};
