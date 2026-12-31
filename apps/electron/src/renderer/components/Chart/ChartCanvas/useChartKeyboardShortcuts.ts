import type { Drawing } from '@marketmind/chart-studies';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { getDrawingClipboard, setDrawingClipboard, useDrawingStore } from '@renderer/store/drawingStore';
import { useEffect, useId } from 'react';
import { useIsLastFocusedChart } from '@renderer/hooks/useIsLastFocusedChart';
import { useKeyboardShortcut } from '@renderer/hooks/useKeyboardShortcut';
import type { BackendExecution } from '../orderLineTypes';
import { useLatestRef } from '../useLatestRef';
import type { useOrderDragHandler } from '../useOrderDragHandler';
import type { useSlTpPlacementMode } from '@renderer/hooks/useSlTpPlacementMode';

export interface UseChartKeyboardShortcutsProps {
  manager: CanvasManager | null;
  symbol?: string;
  panelId?: string;
  timeframe: string;
  slTpPlacement: ReturnType<typeof useSlTpPlacementMode>;
  tsPlacementActive: boolean;
  tsPlacementDeactivate: () => void;
  orderDragHandler: ReturnType<typeof useOrderDragHandler>;
  allExecutions: BackendExecution[];
}

export const useChartKeyboardShortcuts = ({
  manager,
  symbol,
  panelId,
  timeframe,
  slTpPlacement,
  tsPlacementActive,
  tsPlacementDeactivate,
  orderDragHandler,
  allExecutions,
}: UseChartKeyboardShortcutsProps): void => {
  const chartId = useId();
  const isLastFocusedChart = useIsLastFocusedChart(panelId);

  useKeyboardShortcut({
    id: 'trading.cancelSlTpPlacement',
    owner: chartId,
    keys: 'Escape',
    scope: 'when-condition',
    group: 'trading',
    description: 'Cancel SL/TP placement mode',
    descriptionKey: 'shortcuts.trading.cancelSlTpPlacement',
    allowInTypingTarget: true,
    when: () => slTpPlacement.active,
    action: () => {
      slTpPlacement.deactivate();
      manager?.markDirty('overlays');
    },
  });

  useKeyboardShortcut({
    id: 'trading.cancelTrailingStopPlacement',
    owner: chartId,
    keys: 'Escape',
    scope: 'when-condition',
    group: 'trading',
    description: 'Cancel trailing stop placement mode',
    descriptionKey: 'shortcuts.trading.cancelTrailingStopPlacement',
    allowInTypingTarget: true,
    when: () => tsPlacementActive,
    action: () => {
      tsPlacementDeactivate();
      manager?.markDirty('overlays');
    },
  });

  useKeyboardShortcut({
    id: 'trading.cancelOrderDrag',
    owner: chartId,
    keys: 'Escape',
    scope: 'when-condition',
    group: 'trading',
    description: 'Cancel order drag',
    descriptionKey: 'shortcuts.trading.cancelOrderDrag',
    allowInTypingTarget: true,
    when: () => orderDragHandler.isDragging,
    action: () => orderDragHandler.cancelDrag(),
  });

  const getSelectedDrawing = (): Drawing | undefined => {
    if (!symbol) return undefined;
    const { selectedDrawingId, getDrawingsForSymbol } = useDrawingStore.getState();
    return getDrawingsForSymbol(symbol, timeframe).find(({ id }) => id === selectedDrawingId);
  };

  const deleteSelectedDrawing = {
    owner: chartId,
    scope: 'when-condition',
    group: 'drawing',
    description: 'Delete selected drawing',
    descriptionKey: 'shortcuts.drawing.delete',
    when: () => getSelectedDrawing()?.locked === false,
    action: () => {
      const selected = getSelectedDrawing();
      if (!selected) return;
      useDrawingStore.getState().deleteDrawing(selected.id, selected.symbol, selected.interval);
      manager?.markDirty('overlays');
    },
  } as const;

  useKeyboardShortcut(symbol ? { ...deleteSelectedDrawing, id: 'drawing.delete', keys: 'Delete' } : null);
  useKeyboardShortcut(symbol ? { ...deleteSelectedDrawing, id: 'drawing.deleteBackspace', keys: 'Backspace', hidden: true } : null);

  useKeyboardShortcut(symbol ? {
    id: 'drawing.copy',
    owner: chartId,
    keys: 'Mod+C',
    scope: 'when-condition',
    group: 'drawing',
    description: 'Copy selected drawing',
    descriptionKey: 'shortcuts.drawing.copy',
    when: () => getSelectedDrawing() !== undefined,
    action: () => setDrawingClipboard(getSelectedDrawing() ?? null),
  } : null);

  useKeyboardShortcut(symbol ? {
    id: 'drawing.paste',
    owner: chartId,
    keys: 'Mod+V',
    scope: 'when-condition',
    group: 'drawing',
    description: 'Paste drawing',
    descriptionKey: 'shortcuts.drawing.paste',
    when: () => getDrawingClipboard() !== null && isLastFocusedChart(),
    action: () => {
      const source = getDrawingClipboard();
      if (!source) return;
      useDrawingStore.getState().duplicateDrawing(source, {
        offsetIndex: 3,
        targetSymbol: symbol,
        targetInterval: timeframe,
        klines: manager?.getKlines() ?? [],
      });
      manager?.markDirty('overlays');
    },
  } : null);

  const cancelTrailingPlacementRef = useLatestRef(() => {
    if (tsPlacementActive) tsPlacementDeactivate();
  });
  useEffect(() => {
    cancelTrailingPlacementRef.current();
  }, [symbol, cancelTrailingPlacementRef]);

  useEffect(() => {
    if (!slTpPlacement.active || !slTpPlacement.executionId) return;
    const targetExec = allExecutions.find((e) => e.id === slTpPlacement.executionId);
    if (targetExec && targetExec.status !== 'open') {
      slTpPlacement.deactivate();
    }
  }, [allExecutions, slTpPlacement]);
};
