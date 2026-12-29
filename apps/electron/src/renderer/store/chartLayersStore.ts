import type { MarketType } from '@marketmind/types';
import { create } from 'zustand';
import { usePatternStore } from './patternStore';

export const FUTURES_ONLY_LAYERS: ReadonlySet<keyof ChartLayerFlags> = new Set(['heatmap']);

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
  // Keyed on the chart-panel ID (the unique grid-panel id inside the
  // active layout). Earlier this was keyed on `${symbol}:${interval}`,
  // which leaked state across layouts: two BTC@1h panels in different
  // layouts shared flags. Per-panel scoping lets each chart in a
  // layout carry its own visibility set.
  flagsByPanelId: Record<string, ChartLayerFlags>;
  getFlags: (panelId: string) => ChartLayerFlags;
  setFlag: (panelId: string, layer: keyof ChartLayerFlags, visible: boolean) => void;
  toggleFlag: (panelId: string, layer: keyof ChartLayerFlags) => void;
  /** Drop entries for panels that no longer exist (called on layout teardown). */
  pruneRemovedPanels: (knownPanelIds: Set<string>) => void;
}

export const useChartLayersStore = create<ChartLayersState>((set, get) => ({
  flagsByPanelId: {},

  getFlags: (panelId) => resolveFlags(get().flagsByPanelId, panelId),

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

  pruneRemovedPanels: (knownPanelIds) =>
    set((state) => {
      const next: Record<string, ChartLayerFlags> = {};
      let changed = false;
      for (const [id, flags] of Object.entries(state.flagsByPanelId)) {
        if (knownPanelIds.has(id)) next[id] = flags;
        else changed = true;
      }
      return changed ? { flagsByPanelId: next } : state;
    }),
}));

export const useChartLayerFlags = (panelId: string): ChartLayerFlags => {
  const storedFlags = useChartLayersStore((s) => s.flagsByPanelId[panelId]);
  const enabledPatternIds = usePatternStore((s) => s.enabledIdsByPanelId[panelId]);
  return storedFlags ?? getDefaultFlags(enabledPatternIds);
};
