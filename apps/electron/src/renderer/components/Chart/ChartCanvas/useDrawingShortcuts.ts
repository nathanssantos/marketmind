import type { Drawing } from '@marketmind/chart-studies';
import { useIsLastFocusedChart } from '@renderer/hooks/useIsLastFocusedChart';
import { useKeyboardShortcut } from '@renderer/hooks/useKeyboardShortcut';
import { getDrawingClipboard, setDrawingClipboard, useDrawingStore } from '@renderer/store/drawingStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';

const PASTE_OFFSET_IN_CANDLES = 3;

interface DrawingShortcutsProps {
  chartId: string;
  manager: CanvasManager | null;
  symbol?: string;
  panelId?: string;
  timeframe: string;
}

export const useDrawingShortcuts = ({ chartId, manager, symbol, panelId, timeframe }: DrawingShortcutsProps): void => {
  const isLastFocusedChart = useIsLastFocusedChart(panelId);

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
        offsetIndex: PASTE_OFFSET_IN_CANDLES,
        targetSymbol: symbol,
        targetInterval: timeframe,
        klines: manager?.getKlines() ?? [],
      });
      manager?.markDirty('overlays');
    },
  } : null);
};
