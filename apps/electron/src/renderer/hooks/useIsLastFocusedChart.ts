import { useLayoutStore } from '@renderer/store/layoutStore';
import { useCallback, useEffect } from 'react';

const lastFocusedChart = { id: null as string | null };

export const useIsLastFocusedChart = (panelId: string | undefined): (() => boolean) => {
  const isFocused = useLayoutStore((s) => panelId !== undefined && s.focusedPanelId === panelId);

  useEffect(() => {
    if (isFocused && panelId) lastFocusedChart.id = panelId;
  }, [isFocused, panelId]);

  useEffect(() => () => {
    if (lastFocusedChart.id === panelId) lastFocusedChart.id = null;
  }, [panelId]);

  return useCallback(() => !panelId || lastFocusedChart.id === null || lastFocusedChart.id === panelId, [panelId]);
};
