import type { MarketType } from '@marketmind/types';
import { create } from 'zustand';
import { usePatternStore } from './patternStore';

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
  setupMarkers: true,
  heatmap: true,
  candlePatterns: false,
};

const DEFAULT_FLAGS_WITH_ENABLED_PATTERNS: ChartLayerFlags = { ...DEFAULT_FLAGS, candlePatterns: true };

const getDefaultFlags = (enabledPatternIds: string[] | undefined): ChartLayerFlags =>
  enabledPatternIds?.length ? DEFAULT_FLAGS_WITH_ENABLED_PATTERNS : DEFAULT_FLAGS;

const resolveFlags = (flagsByPanelId: Record<string, ChartLayerFlags>, panelId: string): ChartLayerFlags =>
  flagsByPanelId[panelId] ?? getDefaultFlags(usePatternStore.getState().enabledIdsByPanelId[panelId]);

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
  const enabledPatternIds = usePatternStore((s) => s.enabledIdsByPanelId[panelId]);
  return storedFlags ?? getDefaultFlags(enabledPatternIds);
};
