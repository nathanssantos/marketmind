import { useIsLastFocusedChart } from '@renderer/hooks/useIsLastFocusedChart';
import { useKeyboardShortcut } from '@renderer/hooks/useKeyboardShortcut';
import { useDrawingStore } from '@renderer/store/drawingStore';
import { useId } from 'react';

interface UseDrawingHistoryShortcutsProps {
  symbol: string;
  interval: string;
  panelId?: string;
  enabled?: boolean;
}

export const useDrawingHistoryShortcuts = ({ symbol, interval, panelId, enabled = true }: UseDrawingHistoryShortcutsProps): void => {
  const owner = useId();
  const isLastFocusedChart = useIsLastFocusedChart(panelId);
  const isAvailable = enabled && symbol !== '' && interval !== '';

  const undo = {
    owner,
    scope: 'when-condition',
    group: 'drawing',
    description: 'Undo last drawing change',
    descriptionKey: 'shortcuts.drawing.undo',
    when: () => isLastFocusedChart() && useDrawingStore.getState().canUndo(symbol, interval),
    action: () => { useDrawingStore.getState().undo(symbol, interval); },
  } as const;

  const redo = {
    owner,
    scope: 'when-condition',
    group: 'drawing',
    description: 'Redo last undone drawing change',
    descriptionKey: 'shortcuts.drawing.redo',
    when: () => isLastFocusedChart() && useDrawingStore.getState().canRedo(symbol, interval),
    action: () => { useDrawingStore.getState().redo(symbol, interval); },
  } as const;

  useKeyboardShortcut(isAvailable ? { ...undo, id: 'drawing.undo', keys: 'Mod+z' } : null);
  useKeyboardShortcut(isAvailable ? { ...redo, id: 'drawing.redo-shift', keys: 'Mod+Shift+z' } : null);
  useKeyboardShortcut(isAvailable ? { ...redo, id: 'drawing.redo-y', keys: 'Mod+y', hidden: true } : null);
};
