import { useLayoutStore } from '@renderer/store/layoutStore';
import { useCallback, useEffect } from 'react';

const lastFocusedChart: { id: string | null } = { id: null };

const forgetChart = (panelId: string): void => {
  if (lastFocusedChart.id === panelId) lastFocusedChart.id = null;
};

export const useIsLastFocusedChart = (panelId: string | undefined): (() => boolean) => {
  const isFocused = useLayoutStore((s) => panelId !== undefined && s.focusedPanelId === panelId);

  useEffect(() => {
    if (isFocused && panelId) lastFocusedChart.id = panelId;
  }, [isFocused, panelId]);

  useEffect(() => {
    if (!panelId) return;
    return () => forgetChart(panelId);
  }, [panelId]);

  return useCallback(() => !panelId || lastFocusedChart.id === null || lastFocusedChart.id === panelId, [panelId]);
};
