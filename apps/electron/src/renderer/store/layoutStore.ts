import type { MarketType } from '@marketmind/types';
import {
  createChartPanel,
  createNamedPanel,
  generateId,
  getTemplate,
  type LayoutTemplateKey,
} from '@renderer/grid/layoutTemplates';
import { getPanelDef } from '@renderer/grid/panel-registry';
import type {
  ChartType,
  GridPanelConfig,
  GridPosition,
  LayoutPreset,
  LayoutState,
  PanelKind,
  PanelWindowState,
  SymbolTab,
} from '@shared/types/layout';
import { create } from 'zustand';
import { DEFAULT_LAYOUT_SEED } from './seed/defaultLayoutSeed';

const findEmptySlot = (grid: GridPanelConfig[], { w, h }: { w: number; h: number }): GridPosition => {
  const lowestRow = Math.max(0, ...grid.map(({ gridPosition }) => gridPosition.y + gridPosition.h));
  return { x: 0, y: lowestRow, w, h };
};

type LayoutChange = <State extends LayoutState>(state: State) => State | Pick<LayoutState, 'layoutPresets'>;

const changeGrid = (layoutId: string, change: (grid: GridPanelConfig[]) => GridPanelConfig[]): LayoutChange =>
  (state) => {
    const grid = state.layoutPresets.find(({ id }) => id === layoutId)?.grid;
    const changedGrid = grid && change(grid);
    if (!changedGrid || changedGrid === grid) return state;
    return {
      layoutPresets: state.layoutPresets.map((layout) => (layout.id === layoutId ? { ...layout, grid: changedGrid } : layout)),
    };
  };

const changePanel = (
  layoutId: string,
  panelId: string,
  change: (panel: GridPanelConfig) => GridPanelConfig,
): LayoutChange =>
  changeGrid(layoutId, (grid) => grid.map((panel) => (panel.id === panelId ? change(panel) : panel)));

interface LayoutActions {
  addSymbolTab: (symbol: string, marketType: MarketType) => void;
  removeSymbolTab: (tabId: string) => void;
  setActiveSymbolTab: (tabId: string) => void;
  updateTabSymbol: (tabId: string, symbol: string, marketType: MarketType) => void;
  reorderSymbolTabs: (tabIds: string[]) => void;

  addLayout: (name: string, templateKey?: LayoutTemplateKey) => void;
  duplicateLayout: (layoutId: string, newName?: string) => void;
  removeLayout: (layoutId: string) => void;
  setActiveLayout: (layoutId: string) => void;
  renameLayout: (layoutId: string, name: string) => void;
  updateGridLayout: (layoutId: string, panels: GridPanelConfig[]) => void;

  updatePanelGridPosition: (layoutId: string, panelId: string, position: GridPosition) => void;
  setPanelWindowState: (layoutId: string, panelId: string, state: PanelWindowState) => void;
  updatePanelConfig: (layoutId: string, panelId: string, updates: Partial<GridPanelConfig>) => void;
  addPanel: (layoutId: string, timeframe: string) => void;
  addNamedPanel: (layoutId: string, kind: Exclude<PanelKind, 'chart'>) => void;
  removePanel: (layoutId: string, panelId: string) => void;
  hasPanelKind: (layoutId: string, kind: PanelKind) => boolean;

  setFocusedPanel: (panelId: string | null) => void;

  setGridEditMode: (enabled: boolean) => void;
  toggleGridEditMode: () => void;

  setPanelTimeframe: (layoutId: string, panelId: string, timeframe: string) => void;
  setPanelChartType: (layoutId: string, panelId: string, chartType: ChartType) => void;

  hydrate: (state: Partial<LayoutState>) => void;
  getActiveTab: () => SymbolTab | undefined;
  getActiveLayout: () => LayoutPreset | undefined;
  getFocusedPanel: () => GridPanelConfig | undefined;
}

export const useLayoutStore = create<LayoutState & LayoutActions>((set, get) => ({
  symbolTabs: DEFAULT_LAYOUT_SEED.symbolTabs,
  activeSymbolTabId: DEFAULT_LAYOUT_SEED.activeSymbolTabId,
  activeLayoutId: DEFAULT_LAYOUT_SEED.activeLayoutId,
  layoutPresets: DEFAULT_LAYOUT_SEED.layoutPresets,
  focusedPanelId: null,
  gridEditMode: false,

  setGridEditMode: (enabled) => set({ gridEditMode: enabled }),
  toggleGridEditMode: () => set(state => ({ gridEditMode: !state.gridEditMode })),

  addSymbolTab: (symbol, marketType) => set(state => {
    const id = generateId();
    const newTab: SymbolTab = {
      id,
      symbol,
      marketType,
      order: state.symbolTabs.length,
    };
    return { symbolTabs: [...state.symbolTabs, newTab], activeSymbolTabId: id };
  }),

  removeSymbolTab: (tabId) => set(state => {
    if (state.symbolTabs.length <= 1) return state;
    const filtered = state.symbolTabs.filter(t => t.id !== tabId);
    const activeId = state.activeSymbolTabId === tabId
      ? (filtered[0]?.id ?? '')
      : state.activeSymbolTabId;
    return { symbolTabs: filtered, activeSymbolTabId: activeId };
  }),

  setActiveSymbolTab: (tabId) => set({ activeSymbolTabId: tabId }),

  updateTabSymbol: (tabId, symbol, marketType) => set(state => ({
    symbolTabs: state.symbolTabs.map(t =>
      t.id === tabId ? { ...t, symbol, marketType } : t
    ),
  })),

  reorderSymbolTabs: (tabIds) => set(state => ({
    symbolTabs: tabIds
      .map((id, i) => {
        const tab = state.symbolTabs.find(t => t.id === id);
        return tab ? { ...tab, order: i } : null;
      })
      .filter((t): t is SymbolTab => t !== null),
  })),

  addLayout: (name, templateKey = 'empty') => set(state => {
    const template = getTemplate(templateKey);
    const layout: LayoutPreset = {
      id: generateId(),
      name,
      grid: template.buildGrid(),
      order: state.layoutPresets.length,
    };
    return { layoutPresets: [...state.layoutPresets, layout] };
  }),

  duplicateLayout: (layoutId, newName) => set(state => {
    const source = state.layoutPresets.find(l => l.id === layoutId);
    if (!source) return state;
    const layout: LayoutPreset = {
      id: generateId(),
      name: newName ?? `${source.name} (copy)`,
      grid: source.grid.map(p => ({ ...p, id: generateId() })),
      order: state.layoutPresets.length,
    };
    return { layoutPresets: [...state.layoutPresets, layout] };
  }),

  removeLayout: (layoutId) => set(state => {
    if (state.layoutPresets.length <= 1) return state;
    const remainingPresets = state.layoutPresets.filter(l => l.id !== layoutId);
    return {
      layoutPresets: remainingPresets,
      activeLayoutId: state.activeLayoutId === layoutId
        ? remainingPresets[0]?.id ?? ''
        : state.activeLayoutId,
    };
  }),

  setActiveLayout: (layoutId) => set({ activeLayoutId: layoutId }),

  renameLayout: (layoutId, name) => set(state => ({
    layoutPresets: state.layoutPresets.map(l =>
      l.id === layoutId ? { ...l, name } : l
    ),
  })),

  updateGridLayout: (layoutId, panels) => set(changeGrid(layoutId, () => panels)),

  updatePanelGridPosition: (layoutId, panelId, gridPosition) =>
    set(changePanel(layoutId, panelId, (panel) => ({ ...panel, gridPosition }))),

  setPanelWindowState: (layoutId, panelId, windowState) => set(changeGrid(layoutId, (grid) => grid.map((panel) => {
    if (panel.id !== panelId) return windowState === 'maximized' ? { ...panel, windowState: 'normal' } : panel;
    const isLeavingTheGrid = windowState !== 'normal' && panel.windowState === 'normal';
    return { ...panel, windowState, savedGridPosition: isLeavingTheGrid ? panel.gridPosition : panel.savedGridPosition };
  }))),

  updatePanelConfig: (layoutId, panelId, updates) =>
    set(changePanel(layoutId, panelId, (panel) => ({ ...panel, ...updates }) as GridPanelConfig)),

  addPanel: (layoutId, timeframe) => set(changeGrid(layoutId, (grid) =>
    [...grid, createChartPanel(timeframe, findEmptySlot(grid, getPanelDef('chart').defaultLayout))])),

  addNamedPanel: (layoutId, kind) => set(changeGrid(layoutId, (grid) => {
    if (grid.some((panel) => panel.kind === kind)) return grid;
    return [...grid, createNamedPanel(kind, findEmptySlot(grid, getPanelDef(kind).defaultLayout))];
  })),

  removePanel: (layoutId, panelId) =>
    set(changeGrid(layoutId, (grid) => grid.filter(({ id }) => id !== panelId))),

  hasPanelKind: (layoutId, kind) => {
    const layout = get().layoutPresets.find(({ id }) => id === layoutId);
    return !!layout?.grid.some((panel) => panel.kind === kind);
  },

  setFocusedPanel: (panelId) => set({ focusedPanelId: panelId }),

  setPanelTimeframe: (layoutId, panelId, timeframe) =>
    set(changePanel(layoutId, panelId, (panel) => (panel.kind === 'chart' ? { ...panel, timeframe } : panel))),

  setPanelChartType: (layoutId, panelId, chartType) =>
    set(changePanel(layoutId, panelId, (panel) => (panel.kind === 'chart' ? { ...panel, chartType } : panel))),

  hydrate: (incoming) => set(state => ({ ...state, ...incoming })),

  getActiveTab: () => {
    const state = get();
    return state.symbolTabs.find(t => t.id === state.activeSymbolTabId);
  },

  getActiveLayout: () => {
    const state = get();
    return state.layoutPresets.find(l => l.id === state.activeLayoutId);
  },

  getFocusedPanel: () => {
    const state = get();
    const layout = get().getActiveLayout();
    if (!layout || !state.focusedPanelId) return undefined;
    return layout.grid.find(p => p.id === state.focusedPanelId);
  },
}));
