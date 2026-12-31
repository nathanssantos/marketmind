import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { useEffect, useId } from 'react';
import { useKeyboardShortcut } from '@renderer/hooks/useKeyboardShortcut';
import type { BackendExecution } from '../orderLineTypes';
import { useLatestRef } from '@renderer/hooks/useLatestRef';
import type { useOrderDragHandler } from '../useOrderDragHandler';
import { useDrawingShortcuts } from './useDrawingShortcuts';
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

  const cancelWithEscape = {
    owner: chartId,
    keys: 'Escape',
    scope: 'when-condition',
    group: 'trading',
    allowInTypingTarget: true,
  } as const;

  useKeyboardShortcut({
    ...cancelWithEscape,
    id: 'trading.cancelSlTpPlacement',
    description: 'Cancel SL/TP placement mode',
    descriptionKey: 'shortcuts.trading.cancelSlTpPlacement',
    when: () => slTpPlacement.active,
    action: () => {
      slTpPlacement.deactivate();
      manager?.markDirty('overlays');
    },
  });

  useKeyboardShortcut({
    ...cancelWithEscape,
    id: 'trading.cancelTrailingStopPlacement',
    description: 'Cancel trailing stop placement mode',
    descriptionKey: 'shortcuts.trading.cancelTrailingStopPlacement',
    when: () => tsPlacementActive,
    action: () => {
      tsPlacementDeactivate();
      manager?.markDirty('overlays');
    },
  });

  useKeyboardShortcut({
    ...cancelWithEscape,
    id: 'trading.cancelOrderDrag',
    description: 'Cancel order drag',
    descriptionKey: 'shortcuts.trading.cancelOrderDrag',
    when: () => orderDragHandler.isDragging,
    action: () => orderDragHandler.cancelDrag(),
  });

  useDrawingShortcuts({ chartId, manager, symbol, panelId, timeframe });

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
