import { useLayoutStore } from '@renderer/store/layoutStore';
import { useCallback, useEffect } from 'react';

let lastFocusedChartId: string | null = null;

export const useIsLastFocusedChart = (panelId: string | undefined): (() => boolean) => {
  const isFocused = useLayoutStore((s) => panelId !== undefined && s.focusedPanelId === panelId);

  useEffect(() => {
    if (isFocused && panelId) lastFocusedChartId = panelId;
  }, [isFocused, panelId]);

  useEffect(() => () => {
    if (lastFocusedChartId === panelId) lastFocusedChartId = null;
  }, [panelId]);

  return useCallback(() => !panelId || lastFocusedChartId === null || lastFocusedChartId === panelId, [panelId]);
};
