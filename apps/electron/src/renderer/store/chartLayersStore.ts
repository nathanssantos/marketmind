import type { MarketType } from '@marketmind/types';
import { useMemo } from 'react';
import { create } from 'zustand';
import { usePatternStore } from './patternStore';
import { useStrategyStore } from './strategyStore';

const FUTURES_ONLY_LAYERS: ReadonlySet<keyof ChartLayerFlags> = new Set(['heatmap']);

export const isFuturesFlowAvailable = (marketType: MarketType | undefined): boolean => marketType === 'FUTURES';

export const isLayerAvailable = (layer: keyof ChartLayerFlags, marketType: MarketType | undefined): boolean =>
  !FUTURES_ONLY_LAYERS.has(layer) || isFuturesFlowAvailable(marketType);

export interface ChartLayerFlags {
  drawings: boolean;
  indicators: boolean;
  orderLines: boolean;
  setupMarkers: boolean;
  heatmap: boolean;
  candlePatterns: boolean;
}

const DEFAULT_FLAGS: ChartLayerFlags = {
  drawings: true,
  indicators: true,
  orderLines: true,
  setupMarkers: false,
  heatmap: true,
  candlePatterns: false,
};

interface EnabledOnPanel {
  patternIds: string[] | undefined;
  strategyIds: string[] | undefined;
}

const getDefaultFlags = ({ patternIds = [], strategyIds = [] }: EnabledOnPanel): ChartLayerFlags => ({
  ...DEFAULT_FLAGS,
  candlePatterns: patternIds.length > 0,
  setupMarkers: strategyIds.length > 0,
});

const resolveFlags = (flagsByPanelId: Record<string, ChartLayerFlags>, panelId: string): ChartLayerFlags =>
  flagsByPanelId[panelId] ?? getDefaultFlags({
    patternIds: usePatternStore.getState().enabledIdsByPanelId[panelId],
    strategyIds: useStrategyStore.getState().enabledIdsByPanelId[panelId],
  });

interface ChartLayersState {
  flagsByPanelId: Record<string, ChartLayerFlags>;
  setFlag: (panelId: string, layer: keyof ChartLayerFlags, visible: boolean) => void;
  toggleFlag: (panelId: string, layer: keyof ChartLayerFlags) => void;
}

export const useChartLayersStore = create<ChartLayersState>((set) => ({
  flagsByPanelId: {},

  setFlag: (panelId, layer, visible) =>
    set((state) => {
      const current = resolveFlags(state.flagsByPanelId, panelId);
      if (current[layer] === visible) return state;
      return {
        flagsByPanelId: {
          ...state.flagsByPanelId,
          [panelId]: { ...current, [layer]: visible },
        },
      };
    }),

  toggleFlag: (panelId, layer) =>
    set((state) => {
      const current = resolveFlags(state.flagsByPanelId, panelId);
      return {
        flagsByPanelId: {
          ...state.flagsByPanelId,
          [panelId]: { ...current, [layer]: !current[layer] },
        },
      };
    }),
}));

export const useChartLayerFlags = (panelId: string): ChartLayerFlags => {
  const storedFlags = useChartLayersStore((s) => s.flagsByPanelId[panelId]);
  const patternIds = usePatternStore((s) => s.enabledIdsByPanelId[panelId]);
  const strategyIds = useStrategyStore((s) => s.enabledIdsByPanelId[panelId]);
  return useMemo(() => storedFlags ?? getDefaultFlags({ patternIds, strategyIds }), [storedFlags, patternIds, strategyIds]);
};
