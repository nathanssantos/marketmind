import { INDICATOR_CATALOG } from '@marketmind/trading-core';
import type { IndicatorInstance } from '@renderer/store/indicatorStore';
import type { CanvasManager } from '@renderer/utils/canvas/CanvasManager';
import { CHART_CONFIG } from '@shared/constants';
import { useCallback, useEffect, useRef } from 'react';
import { followInstancesOfPanel } from './instancesOfPanel';
import { paneIdOf } from './renderers/types';

export interface UseChartPanelHeightsProps {
  manager: CanvasManager | null;
  showEventRow: boolean;
  indicatorsEnabled?: boolean;
  panelId?: string;
}

const activePaneIdsOf = (instances: IndicatorInstance[]): Set<string> => {
  const paneIds = new Set<string>();
  for (const { visible, catalogType } of instances) {
    const definition = visible ? INDICATOR_CATALOG[catalogType] : undefined;
    if (definition?.render.kind.startsWith('pane-')) paneIds.add(paneIdOf(definition));
  }
  return paneIds;
};

const heightOfPane = (paneId: string): number =>
  (paneId === 'stochastic' ? CHART_CONFIG.STOCHASTIC_PANEL_HEIGHT : CHART_CONFIG.RSI_PANEL_HEIGHT);

export const useChartPanelHeights = ({
  manager,
  showEventRow,
  indicatorsEnabled = true,
  panelId,
}: UseChartPanelHeightsProps): void => {
  const shownPaneIdsRef = useRef<Set<string>>(new Set());

  const applyPanelHeights = useCallback((instances: IndicatorInstance[]) => {
    if (!manager) return;
    const activePaneIds = indicatorsEnabled ? activePaneIdsOf(instances) : new Set<string>();
    for (const paneId of activePaneIds) manager.setPanelHeight(paneId, heightOfPane(paneId));
    for (const paneId of shownPaneIdsRef.current) {
      if (!activePaneIds.has(paneId)) manager.setPanelHeight(paneId, 0);
    }
    shownPaneIdsRef.current = activePaneIds;
  }, [manager, indicatorsEnabled]);

  useEffect(() => followInstancesOfPanel(panelId, applyPanelHeights), [applyPanelHeights, panelId]);

  useEffect(() => {
    manager?.setEventRowHeight(showEventRow ? CHART_CONFIG.EVENT_ROW_HEIGHT : 0);
  }, [manager, showEventRow]);
};
