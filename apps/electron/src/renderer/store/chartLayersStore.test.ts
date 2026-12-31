import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const savedLayoutMock = vi.hoisted(() => vi.fn());

vi.mock('@renderer/services/trpc', () => ({
  trpc: {
    layout: {
      get: { query: savedLayoutMock },
      save: { mutate: vi.fn().mockResolvedValue({ success: true }) },
    },
  },
}));

import { isLayerAvailable, useChartLayerFlags, useChartLayersStore, type ChartLayerFlags } from './chartLayersStore';
import { hydrateLayoutStore, useLayoutStore } from './layoutStore';
import { usePatternStore } from './patternStore';
import { useStrategyStore } from './strategyStore';

const PANEL_ID = 'panel-1';
const PATTERN_ID = 'user-pattern-hammer';

const NEW_PANEL_LAYERS: ChartLayerFlags = {
  drawings: true,
  indicators: true,
  orderLines: true,
  setupMarkers: false,
  heatmap: true,
  candlePatterns: false,
};

const initialLayout = useLayoutStore.getState();

const getPanelIds = (): string[] =>
  useLayoutStore.getState().layoutPresets.flatMap((layout) => layout.grid.map((panel) => panel.id));

const expectNoPanelToShowCandlePatterns = (): void => {
  const panelIds = getPanelIds();
  expect(panelIds.length).toBeGreaterThan(0);
  for (const panelId of panelIds) {
    expect(useChartLayersStore.getState().getFlags(panelId).candlePatterns).toBe(false);
    expect(usePatternStore.getState().getEnabledForPanel(panelId)).toEqual([]);
  }
};

beforeEach(() => {
  useLayoutStore.setState(initialLayout, true);
  useChartLayersStore.setState({ flagsByPanelId: {} });
  usePatternStore.setState({ enabledIdsByPanelId: {} });
  useStrategyStore.setState({ enabledIdsByPanelId: {} });
  savedLayoutMock.mockResolvedValue(null);
});

describe('isLayerAvailable', () => {
  it('keeps the futures-only heatmap layer for futures charts only', () => {
    expect(isLayerAvailable('heatmap', 'FUTURES')).toBe(true);
    expect(isLayerAvailable('heatmap', 'SPOT')).toBe(false);
    expect(isLayerAvailable('heatmap', undefined)).toBe(false);
  });

  it('keeps every other layer on any market', () => {
    for (const layer of ['drawings', 'indicators', 'orderLines', 'setupMarkers', 'candlePatterns'] as const) {
      expect(isLayerAvailable(layer, 'SPOT')).toBe(true);
      expect(isLayerAvailable(layer, 'FUTURES')).toBe(true);
    }
  });
});

describe('candle patterns layer default', () => {
  it('starts off on a new panel and keeps every other layer on', () => {
    const { result } = renderHook(() => useChartLayerFlags(PANEL_ID));
    expect(result.current).toEqual(NEW_PANEL_LAYERS);
  });

  it('starts off on every panel of the seeded layouts', () => {
    expectNoPanelToShowCandlePatterns();
  });

  it('starts off in a new layout and in the copy of a layout that shows patterns', () => {
    const source = initialLayout.layoutPresets[0]!;
    for (const panel of source.grid) usePatternStore.getState().setForPanel(panel.id, [PATTERN_ID]);
    const sourcePanelIds = new Set(source.grid.map((panel) => panel.id));

    useLayoutStore.getState().addLayout('New', 'tradingSwing');
    useLayoutStore.getState().duplicateLayout(source.id);

    const addedPanelIds = getPanelIds().filter((id) => !sourcePanelIds.has(id));
    for (const panelId of addedPanelIds) {
      expect(useChartLayersStore.getState().getFlags(panelId).candlePatterns).toBe(false);
    }
  });

  it('goes back to off when the saved flags and patterns of a panel are cleared', () => {
    usePatternStore.getState().enableForPanel(PANEL_ID, PATTERN_ID);
    useChartLayersStore.getState().setFlag(PANEL_ID, 'heatmap', false);
    expect(useChartLayersStore.getState().getFlags(PANEL_ID).candlePatterns).toBe(true);

    usePatternStore.getState().pruneRemovedPanels(new Set());
    useChartLayersStore.getState().pruneRemovedPanels(new Set());

    expect(useChartLayersStore.getState().getFlags(PANEL_ID)).toEqual(NEW_PANEL_LAYERS);
  });

  it('stays off when another layer is toggled on a panel with no pattern', () => {
    useChartLayersStore.getState().toggleFlag(PANEL_ID, 'heatmap');
    expect(useChartLayersStore.getState().getFlags(PANEL_ID)).toEqual({
      ...NEW_PANEL_LAYERS,
      heatmap: false,
    });
  });
});

describe('candle patterns saved by the user', () => {
  it('keeps showing saved patterns on a panel that has no saved layer flags', () => {
    const { result } = renderHook(() => useChartLayerFlags(PANEL_ID));
    act(() => usePatternStore.getState().hydrate({ enabledIdsByPanelId: { [PANEL_ID]: [PATTERN_ID] } }));
    expect(result.current.candlePatterns).toBe(true);
    expect(useChartLayersStore.getState().getFlags(PANEL_ID).candlePatterns).toBe(true);
  });

  it('keeps saved patterns visible when another layer is toggled', () => {
    usePatternStore.getState().hydrate({ enabledIdsByPanelId: { [PANEL_ID]: [PATTERN_ID] } });
    useChartLayersStore.getState().toggleFlag(PANEL_ID, 'heatmap');
    expect(useChartLayersStore.getState().getFlags(PANEL_ID).candlePatterns).toBe(true);
  });

  it('respects the layer choice saved with the layout, on or off', async () => {
    usePatternStore.getState().hydrate({ enabledIdsByPanelId: { hidden: [PATTERN_ID] } });
    savedLayoutMock.mockResolvedValue({
      layoutPresets: initialLayout.layoutPresets,
      chartLayers: {
        hidden: NEW_PANEL_LAYERS,
        shown: { ...NEW_PANEL_LAYERS, candlePatterns: true },
      },
    });

    await hydrateLayoutStore();

    expect(useChartLayersStore.getState().getFlags('hidden').candlePatterns).toBe(false);
    expect(useChartLayersStore.getState().getFlags('shown').candlePatterns).toBe(true);
  });
});

describe('strategies layer default', () => {
  it('follows the strategies turned on for the panel', () => {
    const { result } = renderHook(() => useChartLayerFlags(PANEL_ID));
    expect(result.current.setupMarkers).toBe(false);

    act(() => useStrategyStore.getState().toggleForPanel(PANEL_ID, 'hull-ma-trend'));

    expect(result.current.setupMarkers).toBe(true);
    expect(useChartLayersStore.getState().getFlags(PANEL_ID).setupMarkers).toBe(true);
  });
});
